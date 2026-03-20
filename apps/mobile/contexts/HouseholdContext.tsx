import React, { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type { Member, Household } from '../../../src/types/database';

interface HouseholdContextValue {
  household: Household | null;
  members: Member[];
  currentMember: Member | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const HouseholdContext = createContext<HouseholdContextValue>({
  household: null,
  members: [],
  currentMember: null,
  loading: true,
  error: null,
  refresh: async () => {},
});

export function useHousehold() {
  return useContext(HouseholdContext);
}

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setLoading(true);
      setError(null);

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setHousehold(null);
        setMembers([]);
        setCurrentMember(null);
        return;
      }

      // Find member record for current user
      const { data: memberData, error: memberError } = await supabase
        .from('members')
        .select('*, households(*)')
        .eq('user_id', user.id)
        .limit(1)
        .single();

      if (memberError || !memberData) {
        setError('No household found');
        return;
      }

      const hh = (memberData as unknown as { households: Household }).households;
      setHousehold(hh);
      setCurrentMember(memberData);

      // Fetch all members
      const { data: allMembers } = await supabase
        .from('members')
        .select('*')
        .eq('household_id', hh.id)
        .order('name');

      setMembers(allMembers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  return (
    <HouseholdContext.Provider value={{ household, members, currentMember, loading, error, refresh }}>
      {children}
    </HouseholdContext.Provider>
  );
}
