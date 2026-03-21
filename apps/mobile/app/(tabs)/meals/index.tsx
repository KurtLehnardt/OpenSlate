import React, { useMemo, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  Modal,
  TextInput,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useHousehold } from '../../../contexts/HouseholdContext';
import { useMealsQuery, type MealWithRecipe } from '../../../hooks/queries/useMealsQuery';
import { useRecipesQuery } from '../../../hooks/queries/useRecipesQuery';
import { usePlanMeal } from '../../../hooks/mutations/useMealMutations';
import { MealCell } from '../../../components/meals/MealCell';
import { RecipeCard } from '../../../components/meals/RecipeCard';
import type { MealType, Recipe } from '@skylite/shared';

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getWeekDates(offset: number): { dates: string[]; label: string } {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(now);
  monday.setDate(now.getDate() + mondayOffset + offset * 7);

  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    dates.push(d.toISOString().split('T')[0]);
  }

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const label = `${monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${sunday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

  return { dates, label };
}

export default function MealsScreen() {
  const router = useRouter();
  const { household, isLoading: householdLoading } = useHousehold();
  const [weekOffset, setWeekOffset] = useState(0);
  const { dates, label: weekLabel } = useMemo(() => getWeekDates(weekOffset), [weekOffset]);

  const startDate = dates[0];
  const endDate = dates[6];
  const { data: meals, isLoading, refetch } = useMealsQuery(startDate, endDate);
  const { data: recipes } = useRecipesQuery();
  const planMeal = usePlanMeal();

  const [showPicker, setShowPicker] = useState(false);
  const [pickerDate, setPickerDate] = useState('');
  const [pickerMealType, setPickerMealType] = useState<MealType>('dinner');
  const [customTitle, setCustomTitle] = useState('');

  const getMeal = useCallback(
    (date: string, mealType: MealType): MealWithRecipe | undefined => {
      return meals?.find((m) => m.date === date && m.meal_type === mealType);
    },
    [meals]
  );

  const handleAddMeal = (date: string, mealType: MealType) => {
    setPickerDate(date);
    setPickerMealType(mealType);
    setCustomTitle('');
    setShowPicker(true);
  };

  const handleSelectRecipe = async (recipe: Recipe) => {
    await planMeal.mutateAsync({
      date: pickerDate,
      mealType: pickerMealType,
      title: recipe.title,
      recipeId: recipe.id,
    });
    setShowPicker(false);
  };

  const handleCustomMeal = async () => {
    if (!customTitle.trim()) return;
    await planMeal.mutateAsync({
      date: pickerDate,
      mealType: pickerMealType,
      title: customTitle.trim(),
    });
    setShowPicker(false);
    setCustomTitle('');
  };


  if (householdLoading) {
    return (
      <View style={styles.noHouseholdContainer}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    );
  }

  if (!household) {
    return (
      <View style={styles.noHouseholdContainer}>
        <Text style={styles.noHouseholdTitle}>No Household</Text>
        <Text style={styles.noHouseholdText}>
          You need to join or create a household before you can plan meals.
        </Text>
        <TouchableOpacity
          style={styles.noHouseholdButton}
          onPress={() => router.push('/settings/household' as any)}
          accessibilityRole="button"
          accessibilityLabel="Go to household settings"
        >
          <Text style={styles.noHouseholdButtonText}>Set Up Household</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Week navigation */}
      <View style={styles.weekNav}>
        <TouchableOpacity
          style={styles.weekNavButton}
          onPress={() => setWeekOffset((o) => o - 1)}
          accessibilityRole="button"
          accessibilityLabel="Previous week"
        >
          <Text style={styles.weekNavArrow}>{'<'}</Text>
        </TouchableOpacity>
        <Text style={styles.weekLabel} accessibilityRole="header">
          {weekLabel}
        </Text>
        <TouchableOpacity
          style={styles.weekNavButton}
          onPress={() => setWeekOffset((o) => o + 1)}
          accessibilityRole="button"
          accessibilityLabel="Next week"
        >
          <Text style={styles.weekNavArrow}>{'>'}</Text>
        </TouchableOpacity>
      </View>

      {/* Meal grid — single horizontal ScrollView wraps the whole grid */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.grid}
        contentContainerStyle={styles.gridContent}
      >
        {/* Fixed day labels column + scrollable meal columns */}
        <View>
          {/* Column headers */}
          <View style={styles.headerRow}>
            <View style={styles.dayLabel} />
            {MEAL_TYPES.map((type) => (
              <View key={type} style={styles.mealTypeHeader}>
                <Text style={styles.mealTypeText}>{type.charAt(0).toUpperCase() + type.slice(1)}</Text>
              </View>
            ))}
          </View>

          {/* Vertical scroll for day rows inside the horizontal scroll */}
          <ScrollView
            refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
            showsVerticalScrollIndicator={false}
          >
            {dates.map((date, idx) => {
              const isToday = date === new Date().toISOString().split('T')[0];
              return (
                <View key={date} style={styles.dayRow}>
                  <View style={[styles.dayLabel, isToday && styles.dayLabelToday]}>
                    <Text style={[styles.dayName, isToday && styles.dayNameToday]}>{DAY_NAMES[idx]}</Text>
                    <Text style={[styles.dayDate, isToday && styles.dayDateToday]}>{date.split('-')[2]}</Text>
                  </View>
                  {MEAL_TYPES.map((type) => (
                    <MealCell
                      key={`${date}-${type}`}
                      meal={getMeal(date, type)}
                      date={date}
                      mealType={type}
                      onAddMeal={handleAddMeal}
                    />
                  ))}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </ScrollView>

      {/* Generate recipe button */}
      <TouchableOpacity
        style={styles.generateButton}
        onPress={() => router.push('/recipe/generate')}
        accessibilityRole="button"
        accessibilityLabel="Generate AI recipe"
      >
        <Text style={styles.generateButtonText}>Generate Recipe</Text>
      </TouchableOpacity>

      {/* Meal picker modal */}
      <Modal visible={showPicker} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowPicker(false)}>
        <View style={styles.pickerContainer}>
          <View style={styles.pickerHeader}>
            <TouchableOpacity
              onPress={() => setShowPicker(false)}
              style={styles.pickerCloseButton}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Text style={styles.pickerCloseText}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.pickerTitle}>
              {pickerMealType.charAt(0).toUpperCase() + pickerMealType.slice(1)} - {pickerDate}
            </Text>
            <View style={styles.pickerCloseButton} />
          </View>

          {/* Custom title input */}
          <View style={styles.customMealRow}>
            <TextInput
              style={styles.customMealInput}
              value={customTitle}
              onChangeText={setCustomTitle}
              placeholder="Or type a meal name..."
              accessibilityLabel="Custom meal name"
              onSubmitEditing={handleCustomMeal}
            />
            <TouchableOpacity
              style={[styles.customMealButton, !customTitle.trim() && styles.customMealButtonDisabled]}
              onPress={handleCustomMeal}
              accessibilityRole="button"
              accessibilityLabel="Add custom meal"
              disabled={!customTitle.trim()}
            >
              <Text style={styles.customMealButtonText}>Add</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.pickerSectionTitle}>Or pick a recipe:</Text>
          <FlatList
            data={recipes ?? []}
            renderItem={({ item }) => (
              <TouchableOpacity
                onPress={() => handleSelectRecipe(item)}
                accessibilityRole="button"
                accessibilityLabel={`Select recipe: ${item.title}`}
              >
                <RecipeCard recipe={item} />
              </TouchableOpacity>
            )}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={styles.emptyText}>No recipes yet</Text>
              </View>
            }
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  weekNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  weekNavButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  weekNavArrow: {
    fontSize: 20,
    color: '#3B82F6',
    fontWeight: '600',
  },
  weekLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  grid: {
    flex: 1,
  },
  gridContent: {
    flexGrow: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  mealTypeHeader: {
    width: 120,
    marginHorizontal: 4,
    alignItems: 'center',
  },
  mealTypeText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
  },
  dayRow: {
    flexDirection: 'row',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  dayLabel: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dayLabelToday: {
    backgroundColor: '#3B82F6',
    borderRadius: 8,
  },
  dayName: {
    fontSize: 12,
    fontWeight: '600',
    color: '#999',
  },
  dayNameToday: {
    color: '#FFF',
  },
  dayDate: {
    fontSize: 16,
    fontWeight: '700',
    color: '#333',
  },
  dayDateToday: {
    color: '#FFF',
  },
  generateButton: {
    backgroundColor: '#7B1FA2',
    marginHorizontal: 16,
    marginVertical: 12,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
  },
  generateButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
  pickerContainer: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  pickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  pickerCloseButton: {
    width: 60,
    minHeight: 44,
    justifyContent: 'center',
  },
  pickerCloseText: {
    fontSize: 16,
    color: '#666',
  },
  pickerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  customMealRow: {
    flexDirection: 'row',
    padding: 16,
    gap: 8,
  },
  customMealInput: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
  },
  customMealButton: {
    backgroundColor: '#3B82F6',
    borderRadius: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
    minHeight: 44,
  },
  customMealButtonDisabled: {
    backgroundColor: '#B0D4FF',
  },
  customMealButtonText: {
    color: '#FFF',
    fontWeight: '600',
    fontSize: 16,
  },
  pickerSectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  empty: {
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 16,
    color: '#999',
  },
  noHouseholdContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: '#F8F9FA',
  },
  noHouseholdTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 12,
  },
  noHouseholdText: {
    fontSize: 16,
    color: '#666',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  noHouseholdButton: {
    backgroundColor: '#3B82F6',
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 14,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  noHouseholdButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
});
