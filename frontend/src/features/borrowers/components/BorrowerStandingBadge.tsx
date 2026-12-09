import Badge, { type BadgeTone } from '../../../components/ui/Badge'
import type { BorrowerEligibilityStatus, BorrowerListStanding } from '../types'

interface BorrowerStandingBadgeProps {
  standing?: BorrowerListStanding
  eligibilityStatus?: BorrowerEligibilityStatus
}

const standingTones: Record<BorrowerListStanding, BadgeTone> = {
  good_standing: 'success',
  first_warning: 'warning',
  final_warning: 'danger',
  restricted: 'danger',
  overdue: 'danger',
  not_available: 'neutral',
}

const standingLabels: Record<BorrowerListStanding, string> = {
  good_standing: 'Good Standing',
  first_warning: 'First Warning',
  final_warning: 'Final Warning',
  restricted: 'Restricted',
  overdue: 'Overdue',
  not_available: 'Standing unavailable',
}

const eligibilityBadges: Record<BorrowerEligibilityStatus, { label: string; tone: BadgeTone }> = {
  eligible: { label: 'Eligible', tone: 'success' },
  ineligible: { label: 'Ineligible', tone: 'danger' },
  unavailable: { label: 'Unavailable', tone: 'neutral' },
}

export default function BorrowerStandingBadge({
  standing,
  eligibilityStatus,
}: BorrowerStandingBadgeProps) {
  if (eligibilityStatus) {
    const badge = eligibilityBadges[eligibilityStatus]
    return <Badge tone={badge.tone}>{badge.label}</Badge>
  }

  const resolvedStanding = standing ?? 'not_available'
  return <Badge tone={standingTones[resolvedStanding]}>{standingLabels[resolvedStanding]}</Badge>
}
