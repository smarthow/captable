/**
 * English messages for the company configuration screens and jurisdiction
 * pack output. Keys are flat; `{name}` placeholders are interpolated.
 */
export const en = {
  // Corporate structure settings
  "corporateStructure.title": "Corporate structure",
  "corporateStructure.description":
    "Jurisdiction, entity type, currency, language, modules and templates used across the cap table.",
  "corporateStructure.save": "Save changes",
  "corporateStructure.saved": "Corporate structure updated",
  "corporateStructure.saveError": "Could not update the corporate structure",
  "corporateStructure.noPermission":
    "You do not have permission to change company settings.",

  "corporateStructure.readOnly":
    "Read-only: you can view but not change these settings.",
  "corporateStructure.vesting.nameRequired": "Give the template a name.",
  "corporateStructure.vesting.frequencyMin":
    "Frequency must be at least 1 month.",
  "corporateStructure.vesting.cliffExceedsTotal":
    "The cliff cannot be longer than the vesting period.",
  "corporateStructure.vesting.newName": "New template",
  "corporateStructure.group.subsidiaries": "Subsidiaries",
  "corporateStructure.group.noCandidates":
    "You are not a member of any other company that could be the parent.",
  "locale.en-US": "English (United States)",
  "locale.pt-BR": "Português (Brasil)",

  "corporateStructure.error.lockedFields":
    "Jurisdiction, entity type and functional currency cannot change once the company has securities or ledger transactions; a data migration is required.",
  "corporateStructure.error.parentForbidden":
    "You need permission to update company settings in the parent company too.",
  "corporateStructure.error.groupCycle":
    "A company cannot be its own parent or ancestor.",
  "corporateStructure.error.groupTooDeep": "Group structure is too deep.",
  "corporateStructure.error.unknownJurisdiction": "Unknown jurisdiction.",
  "corporateStructure.error.entityTypeNotOffered":
    "This entity type is not available in the chosen jurisdiction.",
  "corporateStructure.error.templateNotOffered":
    "An instrument template is not available in the chosen jurisdiction.",
  "corporateStructure.error.authorizedRequired":
    "Enter the authorized shares or quotas for every default class.",
  "corporateStructure.lockedNotice":
    "Jurisdiction, entity type and functional currency are locked because the company already has securities or ledger transactions. Changing them requires a data migration.",
  "corporateStructure.currency.invalid":
    "Use a three-letter ISO 4217 code, e.g. USD or BRL.",
  "corporateStructure.group.ownershipInvalid":
    "Use a percentage between 0 and 100, e.g. 60 or 62.5.",
  "corporateStructure.group.hiddenParent": "A company you are not a member of",
  "corporateStructure.group.removeParent": "Remove parent",
  "corporateStructure.group.parentReadOnly":
    "To change the parent you must be a member of it with rights to update its settings.",
  "corporateStructure.group.hiddenSubsidiaries":
    "+{count} subsidiaries you are not a member of",
  "corporateStructure.error.conflict":
    "The company settings changed at the same time. Please try again.",
  "corporateStructure.jurisdiction.title": "Jurisdiction",
  "corporateStructure.jurisdiction.description":
    "Rules, reports and deadlines come from the jurisdiction pack.",
  "corporateStructure.jurisdiction.label": "Jurisdiction",
  "corporateStructure.entityType.label": "Entity type",
  "corporateStructure.jurisdiction.changeWarning":
    "Changing the jurisdiction, entity type or currency changes validations and reports. Existing share classes switch to the new currency but keep their names and par values: review them under Share classes.",

  "corporateStructure.currency.label": "Functional currency",
  "corporateStructure.currency.help":
    "ISO 4217 currency used for the cap table and reports.",
  "corporateStructure.locale.label": "Language and formats",

  "corporateStructure.modules.title": "Modules",
  "corporateStructure.modules.description":
    "Turn off modules your company does not use.",
  "module.captable": "Cap table",
  "module.securities": "Securities",
  "module.fundraise": "Fundraise",
  "module.transactions": "Transactions",
  "module.reports": "Reports",

  "corporateStructure.instruments.title": "Instrument templates",
  "corporateStructure.instruments.description":
    "Convertible instruments available when recording investments.",
  "corporateStructure.vesting.title": "Vesting templates",
  "corporateStructure.vesting.description":
    "Market default: 48 months with a 12-month cliff.",
  "corporateStructure.vesting.summary":
    "{months} months, {cliff}-month cliff, every {frequency} month(s)",
  "corporateStructure.vesting.add": "Add template",
  "corporateStructure.vesting.name": "Name",
  "corporateStructure.vesting.months": "Total months",
  "corporateStructure.vesting.cliff": "Cliff (months)",
  "corporateStructure.vesting.frequency": "Frequency (months)",
  "corporateStructure.vesting.acceleration": "Acceleration",
  "acceleration.NONE": "None",
  "acceleration.SINGLE_TRIGGER": "Single trigger",
  "acceleration.DOUBLE_TRIGGER": "Double trigger",
  "common.remove": "Remove",

  "corporateStructure.group.title": "Group structure",
  "corporateStructure.group.description":
    "Optional. Link this company to a parent company, e.g. a US holding with a Brazilian subsidiary.",
  "corporateStructure.group.parent": "Parent company",
  "corporateStructure.group.none": "No parent company",
  "corporateStructure.group.ownership": "Parent ownership (%)",

  // Onboarding
  // Compliance calendar (Overview)
  "compliance.title": "Compliance calendar",
  "compliance.description":
    "Legal deadlines from the company's jurisdiction rules.",
  "compliance.empty": "No deadlines in the next 12 months.",
  "compliance.overdue": "Overdue",
  "compliance.dueSoon": "Due soon",
  "compliance.upcoming": "Upcoming",
  "compliance.dueToday": "due today",
  "compliance.daysLeft": "in {days} days",
  "compliance.daysOverdue": "{days} days overdue",
  "compliance.daysLeft.one": "in 1 day",
  "compliance.daysOverdue.one": "1 day overdue",
  "param.instrument.BR_MUTUO_CONVERSIVEL":
    "Convertible loan (mútuo conversível)",
  "param.instrument.BR_INVESTIMENTO_ANJO": "Angel investment contract",
  "param.instrument.CONVERTIBLE_NOTE": "Convertible note",
  "param.instrument.POST_MONEY_SAFE": "Post-money SAFE",
  "param.instrument.PRE_MONEY_SAFE": "Pre-money SAFE",
  "param.instrument.SAFE": "SAFE",
  "compliance.more": "+{count} more",

  "onboarding.jurisdiction.title": "Where is the company incorporated?",
  "onboarding.jurisdiction.description":
    "We pre-configure share classes, instruments and vesting for you. You can change everything later.",
  "onboarding.jurisdiction.loading": "Loading jurisdictions…",
  "onboarding.jurisdiction.loadError":
    "Could not load jurisdictions. Reload the page to try again.",
  "onboarding.error.generic":
    "Something went wrong while creating the company. Please try again.",
  "onboarding.error.submit":
    "Could not submit the form. Check your connection and try again.",
  "onboarding.authorized.label": "Authorized {unit} – {className}",
  "onboarding.authorized.required":
    "Enter a whole number greater than zero (at most 9,223,372,036,854,775,807).",
  "onboarding.preset.shareClasses": "Share classes",
  "onboarding.preset.instruments": "Instruments",
  "onboarding.preset.vesting": "Vesting",

  // Jurisdictions and entity types
  "jurisdiction.GENERIC": "Other / generic",
  "jurisdiction.US-DE": "United States – Delaware",
  "jurisdiction.BR": "Brazil",
  "entityType.C_CORP": "C corporation",
  "entityType.LLC": "Limited liability company (LLC)",
  "entityType.LTDA": "Sociedade limitada (Ltda)",
  "entityType.SA": "Sociedade anônima (S.A.)",
  "entityType.CORPORATION": "Corporation",
  "entityType.PARTNERSHIP": "Partnership",
  "entityType.OTHER": "Other",
  "equityUnit.SHARE": "shares",
  "equityUnit.QUOTA": "quotas",
  "equityUnit.UNIT": "units",

  // Pack validation issues
  "us-de.authorized_shares_exceeded":
    "{className}: issued, reserved and as-converted shares ({required}) exceed the {authorized} authorized shares.",
  "us-de.par_value_negative": "{className}: par value cannot be negative.",
  "us-de.par_value_precision":
    "{className}: par value {parValue} has more than {maxDecimals} decimal places.",
  "us-de.issue_price_below_par":
    "{className}: shares cannot be issued below par ({parValue}).",
  "us-de.preferred_requires_restated_charter":
    "{className}: preferred stock requires an amended and restated charter effective by {issueDate}.",
  "us-de.409a_missing":
    "No 409A valuation is effective on {grantDate}. Grants without a current 409A risk IRC § 409A penalties for the holder; record a valuation before granting.",
  "us-de.409a_expired":
    "The 409A valuation from {valuationDate} expired on {expiresAt}. Refresh the 409A: grants on a stale valuation lose the safe-harbor presumption and risk IRC § 409A penalties.",
  "us-de.exercise_price_below_fmv":
    "Exercise price {exercisePrice} is below the minimum {minimum} (409A FMV {fmv}).",
  "br.quota_nominal_value_required":
    "{className}: quotas must have a positive nominal value.",
  "br.capital_social_mismatch":
    "Subscribed capital ({subscribed}) differs from the declared capital social ({declared}).",
  "br.paid_in_negative": "Paid-in capital cannot be negative.",
  "br.paid_in_exceeds_capital":
    "Paid-in capital ({paidIn}) exceeds the capital social ({declared}).",
  "br.non_voting_preferred_limit":
    "Non-voting or restricted-vote preferred shares ({nonVoting}) exceed 50% of all shares ({total}).",
  "br.authorized_capital_exceeded":
    "Subscribed capital ({subscribed}) exceeds the authorized capital ({authorized}).",
  "br.anjo_principal_required":
    "The angel contribution must be greater than zero.",
  "br.anjo_remuneration_term":
    "Angel investors may be remunerated for at most 84 months (7 years).",
  "br.anjo_redemption_lock":
    "Redemption is only allowed at least 24 months after the contribution.",
  "br.capital_increase_approval_required":
    "Capital increase: requires a shareholders' meeting, or a board resolution within the authorized capital, filed at the Junta Comercial.",
  "br.contract_amendment_required":
    "Issuing quotas changes the capital social: sign an alteração contratual and file it at the Junta Comercial within 30 days.",
  "br.ltda_option_plan":
    "Ltda quotas have no statutory option plan; options are contractual and exercising them requires a contract amendment.",
  "br.cost_basis_missing":
    "{name}: acquisition cost is unknown for at least one holding (e.g. received by transfer or conversion); enter it before filing.",
  "br.anjo_requires_me_epp":
    "Angel investment contracts are only available to microenterprises and small businesses (ME/EPP).",
  "param.field.contractMonths": "Contract term",
  "param.field.remunerationMonths": "Remuneration term",
  "param.field.redemptionLockMonths": "Minimum period before redemption",
  "br.anjo_invalid_months":
    "{field} must be a whole number of months ({value}).",
  "br.anjo_contract_term":
    "The participation contract may last at most 84 months (7 years).",
  "br.ptax_date_outside_year_end":
    "PTAX date {date} is not in December {year}.",
  "br.tax_residence_unknown":
    "{name} has no tax residence and was excluded from the report.",
  "br.historical_brl_cost_missing":
    "{name}: historical acquisition cost in BRL is unknown (each contribution at the PTAX of its payment date).",

  // Compliance events ({name} / {title} come from the event params)
  "us-de.83b_election": "83(b) election – {name}",
  "us-de.annual_report_franchise_tax":
    "Delaware annual report and franchise tax",
  "us-de.llc_annual_tax": "Delaware LLC annual tax",
  "us-de.form_d": "Form D filing – {name}",
  "br.annual_meeting": "Annual quotaholders' meeting (approval of accounts)",
  "br.annual_shareholders_meeting":
    "Annual general shareholders' meeting (AGO)",
  "br.annual_meeting_overdue":
    "Annual quotaholders' meeting overdue (accounts not approved)",
  "br.annual_meeting_overdue_sa":
    "Annual general shareholders' meeting (AGO) overdue",
  "br.junta_registration": "Junta Comercial filing – {act} (signed {date})",
  "br.convertible_maturity": "Convertible maturity – {instrument}, {amount}",

  // Core (engine) validation and events
  "core.negative_quantity": "Quantity cannot be negative.",
  "core.zero_quantity": "Quantity must be greater than zero.",
  "core.invalid_currency": "Currency must be an ISO-4217 code.",
  "core.negative_amount": "Amount cannot be negative.",
  "core.negative_price": "Price per share cannot be negative.",
  "core.invalid_price": "Price per share must be positive.",
  "core.missing_to_stakeholder": "A receiving stakeholder is required.",
  "core.missing_from_stakeholder":
    "The stakeholder giving up the securities is required.",
  "core.self_transfer": "Cannot transfer to the same stakeholder.",
  "core.missing_share_class": "A share class is required.",
  "core.missing_share_class_name": "The new share class needs a name.",
  "core.unknown_share_class": "Unknown share class.",
  "core.invalid_split_ratio": "Split ratio must be positive.",
  "core.missing_equity_plan": "An equity plan is required.",
  "core.missing_source_instrument":
    "Conversions must reference the SAFE or note being converted.",
  "core.missing_principal": "Convertible issuances require a positive amount.",
  "core.authorized_exceeded":
    "{shareClassName}: issued {issued} + reserved {reserved} + proposed {proposed} exceeds the {authorized} authorized by {excess}.",
  "core.valuation_expiry": "Fair-market valuation expiring or expired",
} as const;

export type MessageKey = keyof typeof en;
