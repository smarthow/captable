import type { MessageKey } from "./en";

export const ptBR: Record<MessageKey, string> = {
  "corporateStructure.title": "Estrutura societária",
  "corporateStructure.description":
    "Jurisdição, tipo societário, moeda, idioma, módulos e modelos usados em todo o cap table.",
  "corporateStructure.save": "Salvar alterações",
  "corporateStructure.saved": "Estrutura societária atualizada",
  "corporateStructure.saveError":
    "Não foi possível atualizar a estrutura societária",
  "corporateStructure.noPermission":
    "Você não tem permissão para alterar as configurações da empresa.",

  "corporateStructure.readOnly":
    "Somente leitura: você pode ver, mas não alterar, estas configurações.",
  "corporateStructure.vesting.nameRequired": "Dê um nome ao modelo.",
  "corporateStructure.vesting.frequencyMin":
    "A frequência deve ser de pelo menos 1 mês.",
  "corporateStructure.vesting.cliffExceedsTotal":
    "O cliff não pode ser maior que o período de vesting.",
  "corporateStructure.vesting.newName": "Novo modelo",
  "corporateStructure.group.subsidiaries": "Subsidiárias",
  "corporateStructure.group.noCandidates":
    "Você não participa de outra empresa que possa ser a controladora.",
  "locale.en-US": "English (United States)",
  "locale.pt-BR": "Português (Brasil)",

  "corporateStructure.error.lockedFields":
    "Jurisdição, tipo societário e moeda funcional não podem mudar depois que a empresa tem títulos ou transações no ledger; é necessária uma migração de dados.",
  "corporateStructure.error.parentForbidden":
    "Você também precisa de permissão para alterar as configurações da controladora.",
  "corporateStructure.error.groupCycle":
    "Uma empresa não pode ser controladora ou ancestral de si mesma.",
  "corporateStructure.error.groupTooDeep":
    "A estrutura de grupo é profunda demais.",
  "corporateStructure.error.unknownJurisdiction": "Jurisdição desconhecida.",
  "corporateStructure.error.entityTypeNotOffered":
    "Este tipo societário não está disponível na jurisdição escolhida.",
  "corporateStructure.error.templateNotOffered":
    "Um modelo de instrumento não está disponível na jurisdição escolhida.",
  "corporateStructure.error.authorizedRequired":
    "Informe as ações ou quotas autorizadas de cada classe padrão.",
  "corporateStructure.lockedNotice":
    "Jurisdição, tipo societário e moeda funcional estão bloqueados porque a empresa já tem títulos ou transações no ledger. Alterá-los exige uma migração de dados.",
  "corporateStructure.currency.invalid":
    "Use um código ISO 4217 de três letras, por exemplo USD ou BRL.",
  "corporateStructure.group.ownershipInvalid":
    "Use um percentual entre 0 e 100, por exemplo 60 ou 62,5.",
  "corporateStructure.group.hiddenParent":
    "Uma empresa da qual você não participa",
  "corporateStructure.group.removeParent": "Remover controladora",
  "corporateStructure.group.parentReadOnly":
    "Para trocar a controladora você precisa participar dela com permissão para alterar as configurações.",
  "corporateStructure.group.hiddenSubsidiaries":
    "+{count} subsidiárias das quais você não participa",
  "corporateStructure.error.conflict":
    "As configurações da empresa foram alteradas ao mesmo tempo. Tente novamente.",
  "corporateStructure.jurisdiction.title": "Jurisdição",
  "corporateStructure.jurisdiction.description":
    "Regras, relatórios e prazos vêm do pacote da jurisdição.",
  "corporateStructure.jurisdiction.label": "Jurisdição",
  "corporateStructure.entityType.label": "Tipo societário",
  "corporateStructure.jurisdiction.changeWarning":
    "Alterar a jurisdição, o tipo societário ou a moeda muda validações e relatórios. As classes existentes passam para a nova moeda, mas mantêm nomes e valor nominal: revise-as em Classes de ações.",

  "corporateStructure.currency.label": "Moeda funcional",
  "corporateStructure.currency.help":
    "Moeda ISO 4217 usada no cap table e nos relatórios.",
  "corporateStructure.locale.label": "Idioma e formatos",

  "corporateStructure.modules.title": "Módulos",
  "corporateStructure.modules.description":
    "Desative os módulos que a empresa não usa.",
  "module.captable": "Cap table",
  "module.securities": "Títulos",
  "module.fundraise": "Captação",
  "module.transactions": "Transações",
  "module.reports": "Relatórios",

  "corporateStructure.instruments.title": "Modelos de instrumentos",
  "corporateStructure.instruments.description":
    "Instrumentos conversíveis disponíveis ao registrar investimentos.",
  "corporateStructure.vesting.title": "Modelos de vesting",
  "corporateStructure.vesting.description":
    "Padrão de mercado: 48 meses com cliff de 12 meses.",
  "corporateStructure.vesting.summary":
    "{months} meses, cliff de {cliff} meses, a cada {frequency} mês(es)",
  "corporateStructure.vesting.add": "Adicionar modelo",
  "corporateStructure.vesting.name": "Nome",
  "corporateStructure.vesting.months": "Total de meses",
  "corporateStructure.vesting.cliff": "Cliff (meses)",
  "corporateStructure.vesting.frequency": "Frequência (meses)",
  "corporateStructure.vesting.acceleration": "Aceleração",
  "acceleration.NONE": "Nenhuma",
  "acceleration.SINGLE_TRIGGER": "Single trigger",
  "acceleration.DOUBLE_TRIGGER": "Double trigger",
  "common.remove": "Remover",

  "corporateStructure.group.title": "Estrutura de grupo",
  "corporateStructure.group.description":
    "Opcional. Vincule esta empresa a uma controladora, por exemplo uma holding nos EUA com subsidiária no Brasil.",
  "corporateStructure.group.parent": "Controladora",
  "corporateStructure.group.none": "Sem controladora",
  "corporateStructure.group.ownership": "Participação da controladora (%)",

  "compliance.title": "Calendário de obrigações",
  "compliance.description":
    "Prazos legais das regras da jurisdição da empresa.",
  "compliance.empty": "Nenhum prazo nos próximos 12 meses.",
  "compliance.overdue": "Em atraso",
  "compliance.dueSoon": "Vence em breve",
  "compliance.upcoming": "Próximos",
  "compliance.dueToday": "vence hoje",
  "compliance.daysLeft": "em {days} dias",
  "compliance.daysOverdue": "{days} dias em atraso",
  "compliance.daysLeft.one": "em 1 dia",
  "compliance.daysOverdue.one": "1 dia em atraso",
  "param.instrument.BR_MUTUO_CONVERSIVEL": "Mútuo conversível",
  "param.instrument.BR_INVESTIMENTO_ANJO": "Contrato de investimento-anjo",
  "param.instrument.CONVERTIBLE_NOTE": "Nota conversível",
  "param.instrument.POST_MONEY_SAFE": "SAFE post-money",
  "param.instrument.PRE_MONEY_SAFE": "SAFE pre-money",
  "param.instrument.SAFE": "SAFE",
  "compliance.more": "+{count} outros",

  "onboarding.jurisdiction.title": "Onde a empresa está constituída?",
  "onboarding.jurisdiction.description":
    "Pré-configuramos classes, instrumentos e vesting para você. Tudo pode ser alterado depois.",
  "onboarding.jurisdiction.loading": "Carregando jurisdições…",
  "onboarding.jurisdiction.loadError":
    "Não foi possível carregar as jurisdições. Recarregue a página para tentar de novo.",
  "onboarding.error.generic":
    "Algo deu errado ao criar a empresa. Tente novamente.",
  "onboarding.error.submit":
    "Não foi possível enviar o formulário. Verifique sua conexão e tente novamente.",
  "onboarding.authorized.label": "{unit} autorizadas – {className}",
  "onboarding.authorized.required":
    "Informe um número inteiro maior que zero (no máximo 9.223.372.036.854.775.807).",
  "onboarding.preset.shareClasses": "Classes",
  "onboarding.preset.instruments": "Instrumentos",
  "onboarding.preset.vesting": "Vesting",

  "jurisdiction.GENERIC": "Outra / genérica",
  "jurisdiction.US-DE": "Estados Unidos – Delaware",
  "jurisdiction.BR": "Brasil",
  "entityType.C_CORP": "C corporation",
  "entityType.LLC": "Limited liability company (LLC)",
  "entityType.LTDA": "Sociedade limitada (Ltda)",
  "entityType.SA": "Sociedade anônima (S.A.)",
  "entityType.CORPORATION": "Sociedade por ações",
  "entityType.PARTNERSHIP": "Sociedade de pessoas",
  "entityType.OTHER": "Outro",
  "equityUnit.SHARE": "ações",
  "equityUnit.QUOTA": "quotas",
  "equityUnit.UNIT": "units",

  "us-de.authorized_shares_exceeded":
    "{className}: ações emitidas, reservadas e as-converted ({required}) excedem as {authorized} ações autorizadas.",
  "us-de.par_value_negative": "{className}: o par value não pode ser negativo.",
  "us-de.par_value_precision":
    "{className}: o par value {parValue} tem mais de {maxDecimals} casas decimais.",
  "us-de.issue_price_below_par":
    "{className}: ações não podem ser emitidas abaixo do par value ({parValue}).",
  "us-de.preferred_requires_restated_charter":
    "{className}: ações preferenciais exigem um charter alterado e consolidado (A&R) vigente até {issueDate}.",
  "us-de.409a_missing":
    "Não há avaliação 409A vigente em {grantDate}. Outorgas sem 409A vigente expõem o beneficiário às penalidades da IRC § 409A; registre uma avaliação antes de outorgar.",
  "us-de.409a_expired":
    "A avaliação 409A de {valuationDate} expirou em {expiresAt}. Atualize a 409A: outorgas com avaliação vencida perdem a presunção de safe harbor e ficam sujeitas às penalidades da IRC § 409A.",
  "us-de.exercise_price_below_fmv":
    "O preço de exercício {exercisePrice} está abaixo do mínimo {minimum} (FMV 409A {fmv}).",
  "br.quota_nominal_value_required":
    "{className}: as quotas devem ter valor nominal positivo.",
  "br.capital_social_mismatch":
    "O capital subscrito ({subscribed}) difere do capital social declarado ({declared}).",
  "br.paid_in_negative": "O capital integralizado não pode ser negativo.",
  "br.paid_in_exceeds_capital":
    "O capital integralizado ({paidIn}) excede o capital social ({declared}).",
  "br.non_voting_preferred_limit":
    "Ações preferenciais sem voto ou com voto restrito ({nonVoting}) excedem 50% do total de ações ({total}).",
  "br.authorized_capital_exceeded":
    "O capital subscrito ({subscribed}) excede o capital autorizado ({authorized}).",
  "br.anjo_principal_required":
    "O aporte do investidor-anjo deve ser maior que zero.",
  "br.anjo_remuneration_term":
    "O investidor-anjo pode ser remunerado por no máximo 84 meses (7 anos).",
  "br.anjo_redemption_lock":
    "O resgate só é permitido após, no mínimo, 24 meses do aporte.",
  "br.capital_increase_approval_required":
    "Aumento de capital: exige assembleia geral, ou deliberação do conselho dentro do capital autorizado, arquivada na Junta Comercial.",
  "br.contract_amendment_required":
    "Emitir quotas altera o capital social: assine uma alteração contratual e arquive-a na Junta Comercial em até 30 dias.",
  "br.ltda_option_plan":
    "Quotas de Ltda não têm plano de opções estatutário; as opções são contratuais e o exercício exige alteração contratual.",
  "br.cost_basis_missing":
    "{name}: custo de aquisição desconhecido em pelo menos uma posição (por exemplo, recebida por transferência ou conversão); informe-o antes de declarar.",
  "br.anjo_requires_me_epp":
    "O contrato de investimento-anjo é exclusivo de microempresas e empresas de pequeno porte (ME/EPP).",
  "param.field.contractMonths": "Prazo do contrato",
  "param.field.remunerationMonths": "Prazo de remuneração",
  "param.field.redemptionLockMonths": "Carência para resgate",
  "br.anjo_invalid_months":
    "{field} deve ser um número inteiro de meses ({value}).",
  "br.anjo_contract_term":
    "O contrato de participação pode durar no máximo 84 meses (7 anos).",
  "br.ptax_date_outside_year_end":
    "A data da PTAX {date} não está em dezembro de {year}.",
  "br.tax_residence_unknown":
    "{name} não tem residência fiscal informada e ficou fora do relatório.",
  "br.historical_brl_cost_missing":
    "{name}: custo de aquisição histórico em reais desconhecido (cada aporte pela PTAX da data do pagamento).",

  "us-de.83b_election": "Eleição 83(b) – {name}",
  "us-de.annual_report_franchise_tax":
    "Annual report e franchise tax de Delaware",
  "us-de.llc_annual_tax": "Taxa anual de LLC em Delaware",
  "us-de.form_d": "Arquivamento do Form D – {name}",
  "br.annual_meeting":
    "Reunião ou assembleia anual de sócios (aprovação de contas)",
  "br.annual_shareholders_meeting": "Assembleia geral ordinária (AGO)",
  "br.annual_meeting_overdue":
    "Reunião ou assembleia anual de sócios em atraso (contas não aprovadas)",
  "br.annual_meeting_overdue_sa": "Assembleia geral ordinária (AGO) em atraso",
  "br.junta_registration":
    "Arquivamento na Junta Comercial – {act} (assinado em {date})",
  "br.convertible_maturity": "Vencimento – {instrument}, {amount}",

  "core.negative_quantity": "A quantidade não pode ser negativa.",
  "core.zero_quantity": "A quantidade deve ser maior que zero.",
  "core.invalid_currency": "A moeda deve ser um código ISO 4217.",
  "core.negative_amount": "O valor não pode ser negativo.",
  "core.negative_price": "O preço por ação não pode ser negativo.",
  "core.invalid_price": "O preço por ação deve ser positivo.",
  "core.missing_to_stakeholder": "Informe quem recebe os títulos.",
  "core.missing_from_stakeholder": "Informe quem cede os títulos.",
  "core.self_transfer": "Não é possível transferir para o mesmo titular.",
  "core.missing_share_class": "Informe a classe de ações.",
  "core.missing_share_class_name": "A nova classe precisa de um nome.",
  "core.unknown_share_class": "Classe de ações desconhecida.",
  "core.invalid_split_ratio": "A proporção do desdobramento deve ser positiva.",
  "core.missing_equity_plan": "Informe o plano de incentivo.",
  "core.missing_source_instrument":
    "A conversão deve indicar o SAFE ou o título conversível convertido.",
  "core.missing_principal":
    "Emissões de conversíveis exigem um valor positivo.",
  "core.authorized_exceeded":
    "{shareClassName}: emitidas {issued} + reservadas {reserved} + propostas {proposed} excedem as {authorized} autorizadas em {excess}.",
  "core.valuation_expiry": "Avaliação de valor justo vencendo ou vencida",
};
