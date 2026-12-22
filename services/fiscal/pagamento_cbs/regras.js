/*
 * Pagamentos de CBS — regras puras. Decisões de 22/12/2026 em docs/fiscal/pagamentos_cbs.md.
 * API da Receita: docs.receitafederal.gov.br/apuracao-cbs (pagamentos e recolhimentos, v1.5 de 11/12/2026).
 */

const debitos = require('../debito_cbs/regras');

// Diferença aceita entre o pago e o DARF ou o título (arredondamento). A mesma dos débitos e do DARF
const TOLERANCIA = 0.05;
const { DIAS_JANELA_RECEITA, DIAS_AVISO_LACUNA, BUSCAS_POR_DIA } = debitos;
// A conferência de 5 minutos recalcula as situações não finais e as dos últimos 120 dias
const DIAS_RECALCULO = 120;

const APIS = { PAGAMENTOS: 'Pagamentos', RECOLHIMENTOS: 'Recolhimentos' };
const CAMINHOS_API = { PAGAMENTOS: 'pagamentos', RECOLHIMENTOS: 'recolhimentos' };
const TIPOS = { ADQUIRENTE: 'RAD (recolhimento pelo adquirente)', CONTRIBUINTE: 'PCONT (pagamento do contribuinte)' };

const ORIGENS = {
	PAGO_PELA_EMPRESA: 'Pago pela empresa',
	RECOLHIDO_POR_CLIENTE: 'Recolhido por cliente',
	RECOLHIDO_PELA_EMPRESA: 'Recolhido pela empresa',
};
// Tipo de DARF do SAX que cada origem pode ligar (o recolhido por cliente não tem DARF nem título da empresa)
const TIPO_DARF = { PAGO_PELA_EMPRESA: 'CONTRIBUINTE', RECOLHIDO_PELA_EMPRESA: 'ADQUIRENTE' };

const SITUACOES = {
	CONCILIADO: 'Conciliado',
	TITULO_EM_ABERTO: 'Pago na Receita, título em aberto',
	SEM_TITULO: 'Pago na Receita, sem título',
	SEM_DARF_NO_SAX: 'Sem DARF no MaestriaTech',
	A_CONFERIR: 'A conferir',
	VALOR_DIFERENTE: 'Valor diferente',
	NAO_ABATIDO: 'Recolhido e não abatido do fornecedor',
	CLIENTE_RECEBER_ABERTO: 'Recolhido por cliente, título a receber em aberto',
	CLIENTE_CONFERIDO: 'Recolhido por cliente',
};
// "Pendentes" (filtro inicial da tela): tudo menos o conciliado e o recolhido por cliente já conferido
const PENDENTES = Object.keys(SITUACOES).filter((s) => !['CONCILIADO', 'CLIENTE_CONFERIDO'].includes(s));
// Motivos do sino (uma vez por pagamento e motivo, decisão 15)
const ALERTA = ['TITULO_EM_ABERTO', 'SEM_DARF_NO_SAX', 'VALOR_DIFERENTE', 'CLIENTE_RECEBER_ABERTO', 'NAO_ABATIDO'];

const LIGACOES = { NUMERO: 'Pelo número do DARF', COMPARACAO: 'Pelos valores', MANUAL: 'Manual' };
// Situações do DARF que podem receber o pagamento (SUBSTITUIDO só quando não há outro)
const DARF_LIGAVEIS = ['GERADO', 'VENCIDO', 'PAGO'];

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const igual = (a, b) => Math.abs(r2(a) - r2(b)) <= TOLERANCIA;

/** Origem pela API e pelo tipo do pagamento (1 = RAD, 2 = PCONT). null quando não se aplica. */
function origemDe(api, tipo) {
	const t = Number(tipo);
	if (api === 'RECOLHIMENTOS') return t === 2 ? null : 'RECOLHIDO_PELA_EMPRESA';
	if (api === 'PAGAMENTOS') return t === 2 ? 'PAGO_PELA_EMPRESA' : t === 1 ? 'RECOLHIDO_POR_CLIENTE' : null;
	return null;
}

/** 'MM/AAAA' → 'AAAA-MM-01' (ou null). */
function periodoDe(pa) {
	const m = /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(String(pa || '').trim());
	return m ? `${m[2]}-${m[1]}-01` : null;
}

/**
 * Situação do pagamento (função pura, decisão 10). p: { origem, receberAberto, darf (ligado), titulo (existe), candidatos
 * (quantos DARFs servem), total, darfTotal, tituloValor, tituloBaixado, abatido }.
 */
function situacao(p) {
	if (p.origem === 'RECOLHIDO_POR_CLIENTE') return p.receberAberto ? 'CLIENTE_RECEBER_ABERTO' : 'CLIENTE_CONFERIDO';
	if (!p.darf && !p.titulo) return (Number(p.candidatos) || 0) > 1 ? 'A_CONFERIR' : 'SEM_DARF_NO_SAX';
	const referencia = p.darf ? p.darfTotal : p.tituloValor;
	if (referencia !== null && referencia !== undefined && !igual(p.total, referencia)) return 'VALOR_DIFERENTE';
	if (!p.titulo) return 'SEM_TITULO';
	if (!p.tituloBaixado) return 'TITULO_EM_ABERTO';
	if (p.origem === 'RECOLHIDO_PELA_EMPRESA' && !p.abatido) return 'NAO_ABATIDO';
	return 'CONCILIADO';
}

/** Soma do principal por chave (a mesma chave pode vir em mais de um item). */
function porChave(itens) {
	const m = {};
	for (const i of itens || []) {
		const c = digitos(i.chave);
		if (c) m[c] = r2((m[c] || 0) + r2(i.principal));
	}
	return m;
}

/**
 * O DARF serve para o pagamento pela comparação (decisão 6, passo 2)? p: { tipo, dataArrecadacao, total, itens: [{ periodo,
 * chave, principal }] }; d: { tipo, periodo, total, vencimento, chaves: { chave: valor } }.
 */
function confere(p, d) {
	if (!d || d.tipo !== p.tipo || !d.vencimento || !p.dataArrecadacao || p.dataArrecadacao > d.vencimento) return false;
	if (p.tipo === 'CONTRIBUINTE') {
		const periodos = [...new Set((p.itens || []).map((i) => i.periodo).filter(Boolean))];
		return periodos.length === 1 && periodos[0] === d.periodo && igual(d.total, p.total);
	}
	const pagas = porChave(p.itens);
	const doDarf = Object.fromEntries(Object.entries(d.chaves || {}).map(([c, v]) => [digitos(c), r2(v)]));
	const chaves = Object.keys(pagas);
	return chaves.length > 0 && chaves.length === Object.keys(doDarf).length && chaves.every((c) => doDarf[c] !== undefined && igual(pagas[c], doDarf[c]));
}

/**
 * Escolhe o DARF do SAX para o pagamento (decisão 6). darfs: os candidatos do mesmo tipo, raiz e ambiente, ainda não
 * ligados a outro pagamento: [{ id, tipo, situacao, numero, periodo, total, vencimento, chaves }]. excluir: ids que não
 * podem ser ligados sozinhos (o DARF desligado pelo usuário).
 * Devolve { darf: id | null, ligacao: 'NUMERO' | 'COMPARACAO' | null, candidatos: [ids] }.
 */
function escolherDarf(p, darfs, { excluir = [] } = {}) {
	const fora = new Set((excluir || []).map(Number));
	const lista = (darfs || []).filter((d) => d.tipo === p.tipo && !fora.has(Number(d.id)) && (DARF_LIGAVEIS.includes(d.situacao) || d.situacao === 'SUBSTITUIDO'));
	const numero = digitos(p.numeroDarf);
	if (numero) {
		const pelo = lista.filter((d) => digitos(d.numero) === numero);
		if (pelo.length === 1) return { darf: Number(pelo[0].id), ligacao: 'NUMERO', candidatos: [] };
	}
	const servem = lista.filter((d) => confere(p, d));
	const validos = servem.filter((d) => d.situacao !== 'SUBSTITUIDO');
	const usar = validos.length ? validos : servem;
	if (usar.length === 1) return { darf: Number(usar[0].id), ligacao: 'COMPARACAO', candidatos: [] };
	return { darf: null, ligacao: null, candidatos: usar.map((d) => Number(d.id)) };
}

/** CANDIDATOS gravado ('3,7') ↔ lista de ids. */
const lerCandidatos = (texto) => String(texto || '').split(',').map(Number).filter((n) => n > 0);
const textoCandidatos = (lista) => (lista && lista.length ? lista.join(',').slice(0, 255) : null);

/** ALERTAS gravado ('A,B') ↔ lista; acrescenta o motivo. */
const lerAlertas = (texto) => String(texto || '').split(',').filter(Boolean);
const comAlerta = (texto, motivo) => [...new Set([...lerAlertas(texto), motivo])].join(',').slice(0, 255);

module.exports = {
	TOLERANCIA, DIAS_JANELA_RECEITA, DIAS_AVISO_LACUNA, BUSCAS_POR_DIA, DIAS_RECALCULO, APIS, CAMINHOS_API, TIPOS, ORIGENS, TIPO_DARF, SITUACOES, PENDENTES,
	ALERTA, LIGACOES, DARF_LIGAVEIS, r2, digitos, igual, origemDe, periodoDe, situacao, porChave, confere, escolherDarf, lerCandidatos, textoCandidatos,
	lerAlertas, comAlerta,
};
