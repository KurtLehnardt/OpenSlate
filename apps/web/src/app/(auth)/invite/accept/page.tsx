import { InviteForm } from './invite-form'

export default function InviteAcceptPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; household?: string }>
}) {
  return <InviteForm searchParamsPromise={searchParams} />
}
