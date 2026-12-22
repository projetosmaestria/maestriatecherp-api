/*
 * Painel e alertas da CBS — regras puras. Decisões de 22/12/2026 em docs/fiscal/painel_cbs.md.
 * O painel não consulta a Receita (decisão 1): só lê o que as buscas das telas de origem gravaram.
 */

const debitos = require('../debito_cbs/regras');
const creditos = require('../credito_ibscbs/regras');
const pagamentos = require('../pagamento_cbs/regras');
const darf = require('../darf_cbs/regras');

const SEMAFOROS = { CRITICO: 'Crítico', ATENCAO: 'Atenção', EM_DIA: 'Em dia' };
const BLOCOS = ['BUSCAS', 'DEBITOS', 'CREDITOS', 'DARF', 'PAGAMENTOS'];
const LINKS = {
	CREDITOS: 'accounting/ibs_cbs_credits', DEBITOS: 'accounting/cbs_debits', PAGAMENTOS: 'accounting/cbs_payments', PAINEL: 'accounting/cbs_panel',
};
// As quatro buscas da Receita, com o horário da busca automática (créditos 05:40, débitos 05:50, pagamentos e
// recolhimentos 06:00) e a tela de cada uma
const APIS = {
	CREDITOS: { rotulo: 'Créditos', horario: '05:40', link: LINKS.CREDITOS, nome: 'créditos' },
	DEBITOS: { rotulo: 'Débitos', horario: '05:50', link: LINKS.DEBITOS, nome: 'débitos' },
	PAGAMENTOS: { rotulo: 'Pagamentos', horario: '06:00', link: LINKS.PAGAMENTOS, nome: 'pagamentos' },
	RECOLHIMENTOS: { rotulo: 'Recolhimentos', horario: '06:00', link: LINKS.PAGAMENTOS, nome: 'recolhimentos' },
};
const SITUACOES_API = { OK: 'Em dia', ATRASADA: 'Atrasada', NUNCA: 'Nunca concluída', FALHOU: 'Falhou' };
const CREDENCIAL = { OK: 'Aceita pela Receita', RECUSADA: 'Recusada pela Receita', SEM_CREDENCIAL: 'Não cadastrada' };
// Nova tentativa das buscas automáticas que falharam no dia (decisão 8)
const HORARIOS_NOVA_TENTATIVA = ['12:00', '18:00'];
// Sem busca concluída há mais de 6 dias: crítico (a Receita entrega só os últimos 8 dias de mudanças)
const DIAS_SEM_BUSCA = debitos.DIAS_AVISO_LACUNA;
const BUSCAS_POR_DIA = debitos.BUSCAS_POR_DIA;
// Débitos e créditos considerados no painel: o mês atual e os dois anteriores (o DARF do mês anterior vence no seguinte)
const JANELA_MESES = 3;
const PADROES = { dias_credito_travado: 30, dia_fechamento: 10 };
const LIMITES = { dias_credito_travado: [1, 365], dia_fechamento: [1, 28] };

// Críticos de cada tela (continuam com o aviso imediato) e as divergências que deixam a empresa em atenção
const DEBITOS_CRITICOS = debitos.ALERTA;
const DEBITOS_ATENCAO = debitos.DIVERGENTES.filter((s) => !DEBITOS_CRITICOS.includes(s));
const CREDITOS_ATENCAO = creditos.DIVERGENTES;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const brl = (v) => `R$ ${r2(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Valor de um parâmetro da empresa dentro dos limites (fora deles ou vazio: o padrão). */
function parametro(chave, valor) {
	const n = Number(valor);
	const [min, max] = LIMITES[chave];
	return Number.isInteger(n) && n >= min && n <= max ? n : PADROES[chave];
}

/** 'AAAA-MM-DD' + n dias. */
function somarDias(data, n) {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Primeiro dia do mês de 'AAAA-MM-DD' + n meses. */
function mes(data, n = 0) {
	const d = new Date(Date.UTC(Number(data.slice(0, 4)), Number(data.slice(5, 7)) - 1 + n, 1));
	return d.toISOString().slice(0, 10);
}

/** Período anterior ao do dia (AAAA-MM) e a janela de débitos e créditos do painel { de, ate }. */
const periodoAnterior = (hoje) => mes(hoje, -1).slice(0, 7);
const janela = (hoje) => ({ de: mes(hoje, -(JANELA_MESES - 1)), ate: hoje });

/**
 * Situação de uma busca da Receita: { ultima: { dias } | null, falha (depois da última concluída), credencial
 * (situação), credencialDias (dias desde que a credencial foi gravada) }.
 */
function situacaoApi({ ultima, falha, credencialDias = null }) {
	if (!ultima) return falha ? 'FALHOU' : 'NUNCA';
	if (ultima.dias !== null && ultima.dias > DIAS_SEM_BUSCA) return 'ATRASADA';
	return falha ? 'FALHOU' : 'OK';
}

/** A busca sem sucesso é crítica? (sem credencial, não; credencial gravada há menos de 7 dias e nunca buscou, ainda não) */
function buscaCritica(api, credencial, credencialDias) {
	if (credencial !== 'OK') return false;
	if (api.situacao === 'ATRASADA') return true;
	if (api.situacao === 'NUNCA' || (api.situacao === 'FALHOU' && !api.ultima_concluida)) return credencialDias === null || credencialDias > DIAS_SEM_BUSCA;
	return false;
}

/**
 * Próxima busca automática ('AAAA-MM-DD HH:MM') de uma API. agora: { data: 'AAAA-MM-DD', hora: 'HH:MM' }. Sem a
 * busca diária ligada ou sem credencial aceita, null. Falhou hoje (sem nenhuma concluída) e ainda há cota: a próxima
 * nova tentativa (12:00 ou 18:00).
 */
function proximaAutomatica({ agora, api, agendado, credencial, falhouHoje, concluidaHoje, restantes }) {
	if (!agendado || credencial !== 'OK' || !APIS[api]) return null;
	const horario = APIS[api].horario;
	if (falhouHoje && !concluidaHoje && restantes > 0) {
		const nova = HORARIOS_NOVA_TENTATIVA.find((h) => h > agora.hora);
		if (nova) return `${agora.data} ${nova}`;
	}
	if (agora.hora < horario && !concluidaHoje && !falhouHoje) return `${agora.data} ${horario}`;
	return `${somarDias(agora.data, 1)} ${horario}`;
}

const contagem = (lista) => (lista || []).reduce((s, x) => s + (Number(x.quantidade) || 0), 0);
const doCodigo = (lista, codigo) => (lista || []).find((x) => x.situacao === codigo);

/*
 * Filtro gravado tal qual no sessionStorage da tela de destino (o mesmo formato que cada tela grava: todos os campos,
 * strings, empresa = número da filial, vazio = ""). Situações e "PENDENTES" são os valores dos filtros das telas.
 */
const str = (v) => (v === null || v === undefined ? '' : String(v));
const filtroDebitos = ({ empresa = '', situacao = '', de = '', ate = '' }) => ({ texto: '', empresa: str(empresa), situacao: str(situacao), de: str(de), ate: str(ate) });
const filtroCreditos = ({ empresa = '', situacao = '', de = '', ate = '' }) => ({ texto: '', tributo: 'CBS', empresa: str(empresa), situacao: str(situacao), de: str(de), ate: str(ate) });
const filtroPagamentos = ({ empresa = '', situacao = '' }) => ({ texto: '', origem: '', de: '', ate: '', situacao: str(situacao), empresa: str(empresa) });
/** Configuração da credencial da raiz (tela de créditos). */
const linkConfiguracao = (base) => `${LINKS.CREDITOS}/configuracao?base=${base}`;

/** Texto de um motivo (o mesmo do painel e do resumo diário). */
function texto(bloco, codigo, { quantidade = 0, valor = 0, fornecedores = 0, dias = PADROES.dias_credito_travado, api = null, diasSemBusca = null } = {}) {
	if (bloco === 'BUSCAS') {
		if (codigo === 'SEM_CREDENCIAL') return 'Credencial da Receita não cadastrada: sem ela as buscas de créditos, débitos e pagamentos não rodam. Grave em Créditos de CBS/IBS > Configurar.';
		if (codigo === 'CREDENCIAL_RECUSADA') return 'Credencial da Receita recusada: gere uma nova no portal da Receita e grave em Créditos de CBS/IBS > Configurar.';
		const nome = APIS[api] ? APIS[api].nome : 'buscas';
		return diasSemBusca === null
			? `Buscas: nenhuma busca de ${nome} concluída na Receita.`
			: `Buscas: ${nome} sem busca concluída há ${diasSemBusca} dias (a Receita entrega só os últimos ${debitos.DIAS_JANELA_RECEITA} dias de mudanças).`;
	}
	if (bloco === 'DEBITOS') return `Débitos: ${quantidade} em "${debitos.SITUACOES[codigo] || codigo}".`;
	if (bloco === 'CREDITOS') {
		if (codigo === 'TRAVADO') return `Créditos: ${brl(valor)} travados com ${plural(fornecedores, 'fornecedor', 'fornecedores')} há mais de ${dias} dias.`;
		return `Créditos: ${quantidade} em "${creditos.SITUACOES[codigo] || codigo}".`;
	}
	if (bloco === 'DARF') {
		if (codigo === 'VENCIDO') return `DARF: ${plural(quantidade, 'vencido', 'vencidos')} sem baixa (${brl(valor)}).`;
		if (codigo === 'VENCENDO') return `DARF: ${quantidade} ${quantidade === 1 ? 'vence' : 'vencem'} em até ${darf.DIAS_AVISO_VENCIMENTO} dias (${brl(valor)}).`;
		return `DARF: ${quantidade} ${quantidade === 1 ? 'baixado' : 'baixados'} sem a Receita confirmar o pagamento.`;
	}
	return `Pagamentos: ${quantidade} em "${pagamentos.SITUACOES[codigo] || codigo}".`;
}

/**
 * Motivos de uma empresa (decisão 3), a partir dos blocos já montados. Bloco bloqueado (sem permissão) não conta.
 * Cada motivo: { nivel, bloco, codigo, texto, link, filtro, quantidade, valor }.
 */
function motivos(e, { dias = PADROES.dias_credito_travado } = {}) {
	const lista = [];
	const add = (nivel, bloco, codigo, link, filtro, dados = {}) => lista.push({
		nivel, bloco, codigo, texto: texto(bloco, codigo, { dias, ...dados }), link, filtro: filtro || null, quantidade: Number(dados.quantidade) || 0, valor: r2(dados.valor),
	});
	const emp = (x) => (x && x.sem_filial ? '' : String(e.filial));
	const b = e.buscas;
	if (b && !b.bloqueado) {
		if (b.credencial && b.credencial.situacao === 'RECUSADA') add('CRITICO', 'BUSCAS', 'CREDENCIAL_RECUSADA', linkConfiguracao(e.base), null, { quantidade: 1 });
		// Sem credencial nenhuma busca roda: atenção (senão a empresa pareceria em dia sem dado nenhum da Receita)
		if (b.credencial && b.credencial.situacao === 'SEM_CREDENCIAL') add('ATENCAO', 'BUSCAS', 'SEM_CREDENCIAL', linkConfiguracao(e.base), null, { quantidade: 1 });
		for (const a of b.apis || []) {
			if (buscaCritica(a, b.credencial && b.credencial.situacao, b.credencial_dias)) {
				add('CRITICO', 'BUSCAS', `SEM_BUSCA_${a.api}`, APIS[a.api].link, null, { quantidade: 1, api: a.api, diasSemBusca: a.ultima_concluida ? a.dias_sem_busca : null });
			}
		}
	}
	const d = e.debitos;
	if (d && !d.bloqueado && !d.sem_script) {
		const ordem = [...DEBITOS_CRITICOS.map((s) => ['CRITICO', s]), ...DEBITOS_ATENCAO.map((s) => ['ATENCAO', s])];
		for (const [nivel, s] of ordem) {
			const x = doCodigo(d.pendentes, s);
			if (x && x.quantidade) add(nivel, 'DEBITOS', s, LINKS.DEBITOS, filtroDebitos({ empresa: emp(x), situacao: s, de: d.de, ate: d.ate }), x);
		}
	}
	const c = e.creditos;
	if (c && !c.bloqueado && !c.sem_script) {
		for (const s of CREDITOS_ATENCAO) {
			const x = doCodigo(c.divergentes, s);
			if (x && x.quantidade) add('ATENCAO', 'CREDITOS', s, LINKS.CREDITOS, filtroCreditos({ empresa: emp(x), situacao: s, de: c.de, ate: c.ate }), x);
		}
		const t = c.travado;
		if (t && t.total > 0) {
			const desde = t.fornecedores.map((f) => f.desde).filter(Boolean).sort()[0] || '';
			add('ATENCAO', 'CREDITOS', 'TRAVADO', LINKS.CREDITOS, filtroCreditos({ empresa: String(e.filial), situacao: 'AGUARDANDO_FORNECEDOR', de: desde, ate: t.ate || '' }),
				{ quantidade: t.fornecedores.reduce((s, f) => s + (Number(f.notas) || 0), 0), valor: t.total, fornecedores: t.fornecedores.length, dias: t.dias });
		}
	}
	const f = e.darf;
	if (f && !f.bloqueado && !f.sem_script) {
		const soma = (l) => r2((l || []).reduce((s, x) => s + r2(x.total), 0));
		const linkDarf = (l) => ((l || []).every((x) => x.tipo === 'ADQUIRENTE') ? LINKS.CREDITOS : LINKS.DEBITOS);
		if ((f.vencidos || []).length) add('CRITICO', 'DARF', 'VENCIDO', linkDarf(f.vencidos), null, { quantidade: f.vencidos.length, valor: soma(f.vencidos) });
		if ((f.vencendo || []).length) add('ATENCAO', 'DARF', 'VENCENDO', linkDarf(f.vencendo), null, { quantidade: f.vencendo.length, valor: soma(f.vencendo) });
		if ((f.sem_confirmacao || []).length) add('ATENCAO', 'DARF', 'SEM_CONFIRMACAO', linkDarf(f.sem_confirmacao), null, { quantidade: f.sem_confirmacao.length, valor: soma(f.sem_confirmacao) });
	}
	const p = e.pagamentos;
	if (p && !p.bloqueado && !p.sem_script) {
		for (const x of p.pendentes || []) {
			if (x.quantidade) add('ATENCAO', 'PAGAMENTOS', x.situacao, LINKS.PAGAMENTOS, filtroPagamentos({ empresa: emp(x), situacao: x.situacao }), { quantidade: x.quantidade, valor: x.total });
		}
	}
	return lista;
}

/** Semáforo pelos motivos: algum crítico, crítico; algum de atenção, atenção; senão, em dia. */
function semaforo(lista) {
	if ((lista || []).some((m) => m.nivel === 'CRITICO')) return 'CRITICO';
	if ((lista || []).some((m) => m.nivel === 'ATENCAO')) return 'ATENCAO';
	return 'EM_DIA';
}

/**
 * Motivos de atenção de várias empresas somados para o resumo diário (decisão 12): um por bloco e motivo, com a
 * quantidade e o valor somados. Devolve [{ motivo: 'BLOCO:CODIGO', quantidade, valor, texto }].
 */
function resumo(empresas) {
	const porMotivo = new Map();
	for (const e of empresas || []) {
		for (const m of e.motivos || []) {
			// Buscas e credencial têm aviso próprio (imediato); a falta de credencial não vira resumo diário
			if (m.nivel !== 'ATENCAO' || m.bloco === 'BUSCAS') continue;
			const chave = `${m.bloco}:${m.codigo}`;
			const atual = porMotivo.get(chave) || { motivo: chave, bloco: m.bloco, codigo: m.codigo, quantidade: 0, valor: 0, fornecedores: 0, dias: 0 };
			atual.quantidade += m.quantidade;
			atual.valor = r2(atual.valor + m.valor);
			if (m.codigo === 'TRAVADO') {
				const t = (e.creditos && e.creditos.travado) || {};
				atual.fornecedores += (t.fornecedores || []).length;
				atual.dias = atual.dias ? Math.min(atual.dias, t.dias) : t.dias;
			}
			porMotivo.set(chave, atual);
		}
	}
	return [...porMotivo.values()].map((m) => ({ motivo: m.motivo, quantidade: m.quantidade, valor: m.valor, texto: texto(m.bloco, m.codigo, m) }));
}

/**
 * Há novidade desde o último resumo enviado ao usuário? Motivo novo, ou com quantidade ou valor maior.
 * anteriores: Map(motivo → { quantidade, valor }).
 */
function novidade(atuais, anteriores) {
	return (atuais || []).some((m) => {
		const a = anteriores.get(m.motivo);
		return !a || m.quantidade > Number(a.quantidade) || r2(m.valor) > r2(a.valor) + 0.005;
	});
}

/** Título do resumo diário. */
const tituloResumo = (atuais) => {
	const n = (atuais || []).length;
	return `CBS: ${n} ${n === 1 ? 'ponto' : 'pontos'} de atenção`;
};

/**
 * A recusa conta como "credencial recusada"? Só o token negado com status e corpo confirmados (credito_ibscbs/recusa_token.js
 * marca credencial: true), nunca instabilidade (5xx, 429, rede, HTML de gateway ou 4xx desconhecido).
 */
const ehRecusa = (erro) => !!(erro && erro.credencial === true && [400, 401, 403].includes(Number(erro.http)));

module.exports = {
	SEMAFOROS, BLOCOS, LINKS, APIS, SITUACOES_API, CREDENCIAL, HORARIOS_NOVA_TENTATIVA, DIAS_SEM_BUSCA, BUSCAS_POR_DIA, JANELA_MESES, PADROES, LIMITES,
	DEBITOS_CRITICOS, DEBITOS_ATENCAO, CREDITOS_ATENCAO,
	r2, brl, dataBr, parametro, somarDias, mes, periodoAnterior, janela, situacaoApi, buscaCritica, proximaAutomatica, contagem, texto, motivos, semaforo, resumo,
	novidade, tituloResumo, ehRecusa, filtroDebitos, filtroCreditos, filtroPagamentos, linkConfiguracao,
};
