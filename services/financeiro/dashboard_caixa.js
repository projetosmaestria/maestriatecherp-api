const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiaisUsuario = require('../../utils/filiais_usuario');
const contasAcesso = require('./contas_acesso');

/*
 * Dashboard Caixa (724) e Dashboard Caixa Anual (725): o extrato conciliado das contas movimento por plano financeiro.
 *
 * Regra única (a mesma do saldo das contas em services/financeiro/saldo_contas.js, do Dashboard Financeiro e da
 * listagem de Contas movimento): lançamentos conciliados (mv_conta.CONCILIADO = 'S') pela data da conciliação, das
 * contas bancárias e financeiras (sem caixa e transição, como o quadro de contas do Fluxo de caixa). Crédito é entrada e
 * débito é saída, qualquer que seja o plano; transferências entre contas entram pelo plano do lançamento, como os demais.
 *
 * Plano, projeto: os do próprio lançamento ou, quando ele tem rateio (mv_conta_rateio → ct_rateio), os de cada linha do
 * rateio, com o valor do lançamento repartido na proporção do rateio (sem valor no rateio: em partes iguais). Assim a
 * soma por plano é sempre igual ao movimento das contas. A ligação lançamento × título (contas_mvtos) não é usada: na
 * base de testes ela aponta títulos de outros valores e não fecha com o lançamento.
 *
 * Empresa: a da conta (ct_mvto.FILIAL), liberada ao usuário em Colaboradores > Liberação de filial; contas: as
 * liberadas em Colaboradores > Contas do colaborador (supervisor e acesso restrito: todas).
 */

class ErroParametro extends Error {}
class ErroAcesso extends Error {}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const FIN = () => bancoEmpresa.banco('financeiro');
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);

function hojeLocal() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ultimoDia(ano, mes) {
	return `${ano}-${String(mes).padStart(2, '0')}-${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, '0')}`;
}

/**
 * Filtros: período (data_inicial/data_final, padrão o mês atual, até um ano) ou, no anual, o ano (os 12 meses).
 * tipo_conta B (bancárias), F (financeiras) ou vazio (as duas).
 */
function lerFiltros(q = {}, { anual = false, hoje = hojeLocal() } = {}) {
	let ini;
	let fim;
	let ano = null;
	if (anual) {
		ano = inteiro(q.ano) || Number(hoje.slice(0, 4));
		if (ano < 1990 || ano > 2100) throw new ErroParametro('Escolha um ano válido.');
		ini = `${ano}-01-01`;
		fim = `${ano}-12-31`;
	} else {
		ini = dataValida(q.data_inicial) || `${hoje.slice(0, 7)}-01`;
		fim = dataValida(q.data_final) || ultimoDia(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)));
		if (fim < ini) [ini, fim] = [fim, ini];
		const dias = Math.round((new Date(`${fim}T12:00:00`) - new Date(`${ini}T12:00:00`)) / 86400000) + 1;
		if (dias > 366) throw new ErroParametro('Escolha um período de até um ano. Para o ano inteiro mês a mês, use o Dashboard Caixa Anual.');
	}
	return {
		anual, ano, ini, fim,
		filial: inteiro(q.filial) || null,
		projeto: inteiro(q.projeto) || null,
		tipoConta: ['B', 'F'].includes(q.tipo_conta) ? q.tipo_conta : '',
		todosPlanos: q.todos_planos === 'S',
	};
}

/** Condição das contas (apelido c = ct_mvto): tipo, empresa e acesso do usuário. */
async function condicaoContas(f, req) {
	const partes = [`c.CODIGO <> 0`, `c.TIPO_CONTA NOT IN ('T', 'C')`];
	if (f.tipoConta) partes.push(`c.TIPO_CONTA = :tipoConta`);
	if (f.filial) {
		if (!(await filiaisUsuario.liberada(req, f.filial))) {
			throw new ErroAcesso(`A empresa ${f.filial} não está liberada para você. Peça a liberação em Cadastros &gt; Colaboradores &gt; Liberação de filial.`);
		}
		partes.push(`c.FILIAL = :filial`);
	}
	return partes.join(' AND ') + (await filiaisUsuario.condicao(req, 'c.FILIAL')) + (await contasAcesso.condicao(req, 'c.CODIGO'));
}

let rateioExiste = new Map(); // banco → true/false (mv_conta_rateio não existe em todas as bases)
async function temRateio() {
	const banco = String(FIN());
	if (!rateioExiste.has(banco)) {
		const [l] = await db_financeiro.query(
			`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'mv_conta_rateio'`,
			{ replacements: { banco }, type: QueryTypes.SELECT });
		rateioExiste.set(banco, Number(l.n) > 0);
	}
	return rateioExiste.get(banco);
}

/**
 * Movimento conciliado somado por mês (MM; no período mensal, '00'), plano e crédito/débito.
 * Linhas: { MES, PLANO, CD, VALOR }.
 */
async function somarMovimento(f, req) {
	const contas = await condicaoContas(f, req);
	const rateio = await temRateio();
	const mes = f.anual ? `DATE_FORMAT(MV.DATA_CONCILIACAO, '%m')` : `'00'`;
	const comuns = `MV.CODIGO <> 0 AND MV.CONCILIADO = 'S' AND MV.DATA_CONCILIACAO BETWEEN :ini AND :fim AND ${contas}`;

	const semRateio = `
		SELECT ${mes} MES, IFNULL(MV.CENTRO_CUSTO, 0) PLANO, MV.CREDITO_DEBITO CD, SUM(ROUND(MV.VALOR, 2)) VALOR
		  FROM ${FIN()}.mv_conta MV
		  JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		  ${rateio ? `LEFT JOIN (SELECT DISTINCT MV_CONTA_ID ID FROM ${FIN()}.mv_conta_rateio) mr ON mr.ID = MV.CODIGO` : ''}
		 WHERE ${comuns}${rateio ? ' AND mr.ID IS NULL' : ''}${f.projeto ? ' AND MV.ID_PROJETO = :projeto' : ''}
		 GROUP BY MES, PLANO, CD`;
	const comRateio = `
		SELECT ${mes} MES, IFNULL(ra.PLANO_ID, 0) PLANO, MV.CREDITO_DEBITO CD,
		       SUM(ROUND(MV.VALOR, 2) * IF(t.SOMA > 0, IFNULL(ra.VALOR, 0) / t.SOMA, 1 / t.QTD)) VALOR
		  FROM ${FIN()}.mv_conta MV
		  JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		  JOIN ${FIN()}.mv_conta_rateio m ON m.MV_CONTA_ID = MV.CODIGO
		  JOIN ${FIN()}.ct_rateio ra ON ra.ID = m.RATEIO_ID
		  JOIN (SELECT m2.MV_CONTA_ID ID, SUM(IFNULL(r2.VALOR, 0)) SOMA, COUNT(*) QTD
		          FROM ${FIN()}.mv_conta_rateio m2 JOIN ${FIN()}.ct_rateio r2 ON r2.ID = m2.RATEIO_ID
		         GROUP BY m2.MV_CONTA_ID) t ON t.ID = MV.CODIGO
		 WHERE ${comuns}${f.projeto ? ' AND ra.PROJETO_ID = :projeto' : ''}
		 GROUP BY MES, PLANO, CD`;
	// Lançamento com rateio cujas linhas sumiram de ct_rateio: conta pelo próprio plano (não some do total)
	const rateioOrfao = `
		SELECT ${mes} MES, IFNULL(MV.CENTRO_CUSTO, 0) PLANO, MV.CREDITO_DEBITO CD, SUM(ROUND(MV.VALOR, 2)) VALOR
		  FROM ${FIN()}.mv_conta MV
		  JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		 WHERE ${comuns}${f.projeto ? ' AND MV.ID_PROJETO = :projeto' : ''}
		   AND EXISTS (SELECT 1 FROM ${FIN()}.mv_conta_rateio m WHERE m.MV_CONTA_ID = MV.CODIGO)
		   AND NOT EXISTS (SELECT 1 FROM ${FIN()}.mv_conta_rateio m JOIN ${FIN()}.ct_rateio ra ON ra.ID = m.RATEIO_ID WHERE m.MV_CONTA_ID = MV.CODIGO)
		 GROUP BY MES, PLANO, CD`;

	const sql = rateio ? `${semRateio}\nUNION ALL${comRateio}\nUNION ALL${rateioOrfao}` : semRateio;
	return db_financeiro.query(sql, {
		replacements: { ini: f.ini, fim: f.fim, tipoConta: f.tipoConta, filial: f.filial, projeto: f.projeto },
		type: QueryTypes.SELECT,
	});
}

async function buscarPlanos() {
	return db_principal.query(
		`SELECT PL.CODIGO, TRIM(PL.COD_CONTABIL) COD_CONTABIL, TRIM(PL.NOME) NOME, PL.RECEITA_DESPESA, PL.ATIVO, PL.TIPO
		   FROM ${bancoEmpresa.banco('principal')}.plano_financeiro PL
		  WHERE PL.CODIGO <> 0`,
		{ type: QueryTypes.SELECT });
}

/** Ordem natural do código contábil (1.2 antes de 1.10). */
function compararCodigo(a, b) {
	const pa = String(a).split('.');
	const pb = String(b).split('.');
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		if (pa[i] === undefined) return -1;
		if (pb[i] === undefined) return 1;
		const na = Number(pa[i]);
		const nb = Number(pb[i]);
		if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
		if (pa[i] !== pb[i]) return pa[i].localeCompare(pb[i]);
	}
	return 0;
}

const SEM_PLANO = { CODIGO: 0, COD_CONTABIL: '—', NOME: 'Sem plano financeiro', RECEITA_DESPESA: '', ATIVO: 'S', TIPO: 'O' };

/**
 * Monta a árvore: cada plano com entradas, saídas e saldo por coluna (meses no anual; uma coluna no período), os pais
 * somando os filhos (pelo código contábil: 1.02 é filho de 1). Lançamento de plano que não existe mais vai para
 * "Sem plano financeiro". Sem todos_planos, só os planos com valor (e os pais deles).
 */
function montarArvore(linhas, planos, { colunas, todosPlanos }) {
	const indice = colunas.reduce((m, c, i) => m.set(c, i), new Map());
	const porCodigo = new Map(planos.map((p) => [Number(p.CODIGO), p]));
	const nos = new Map(); // código contábil → nó
	const chave = (p) => (p.COD_CONTABIL ? String(p.COD_CONTABIL) : `#${p.CODIGO}`);
	const vazio = () => colunas.map(() => 0);
	const no = (p) => {
		const k = chave(p);
		if (!nos.has(k)) nos.set(k, { codigo: Number(p.CODIGO), cod_contabil: k, nome: p.NOME || '', tipo: p.RECEITA_DESPESA || '', entradas: vazio(), saidas: vazio(), proprio: false });
		return nos.get(k);
	};
	const porContabil = new Map();
	planos.forEach((p) => { if (!porContabil.has(chave(p))) porContabil.set(chave(p), p); });

	for (const l of linhas) {
		const i = indice.get(String(l.MES));
		if (i === undefined) continue;
		const plano = porCodigo.get(Number(l.PLANO)) || SEM_PLANO;
		const valor = Number(l.VALOR) || 0;
		// O plano e todos os pais existentes recebem o valor
		let k = chave(plano);
		const alvo = no(plano);
		alvo.proprio = true;
		const destino = [alvo];
		while (k.includes('.')) {
			k = k.slice(0, k.lastIndexOf('.'));
			if (porContabil.has(k)) destino.push(no(porContabil.get(k)));
		}
		for (const d of destino) (l.CD === 'C' ? d.entradas : d.saidas)[i] += valor;
	}

	if (todosPlanos) planos.filter((p) => p.ATIVO === 'S' && ['T', 'O'].includes(p.TIPO)).forEach(no);

	const temFilho = new Set();
	for (const k of nos.keys()) if (k.includes('.')) temFilho.add(k.slice(0, k.lastIndexOf('.')));

	return [...nos.values()]
		.sort((a, b) => (a.cod_contabil === '—' ? 1 : b.cod_contabil === '—' ? -1 : compararCodigo(a.cod_contabil, b.cod_contabil)))
		.map((n) => {
			const entradas = n.entradas.map(r2);
			const saidas = n.saidas.map(r2);
			const saldo = entradas.map((e, i) => r2(e - saidas[i]));
			return {
				codigo: n.codigo, cod_contabil: n.cod_contabil, nome: n.nome, tipo: n.tipo,
				nivel: n.cod_contabil === '—' ? 1 : n.cod_contabil.split('.').length,
				tem_filhos: temFilho.has(n.cod_contabil),
				entradas, saidas, saldo,
				total_entradas: r2(entradas.reduce((s, v) => s + v, 0)),
				total_saidas: r2(saidas.reduce((s, v) => s + v, 0)),
				total: r2(saldo.reduce((s, v) => s + v, 0)),
			};
		});
}

/** Totais por coluna (só o movimento: cada lançamento conta uma vez, não os pais). */
function totaisPorColuna(linhas, colunas) {
	const indice = colunas.reduce((m, c, i) => m.set(c, i), new Map());
	const entradas = colunas.map(() => 0);
	const saidas = colunas.map(() => 0);
	for (const l of linhas) {
		const i = indice.get(String(l.MES));
		if (i === undefined) continue;
		(l.CD === 'C' ? entradas : saidas)[i] += Number(l.VALOR) || 0;
	}
	return colunas.map((c, i) => ({ coluna: c, entradas: r2(entradas[i]), saidas: r2(saidas[i]), resultado: r2(entradas[i] - saidas[i]) }));
}

/** Período: { data_inicial, data_final, totais, planos } (planos com entradas/saidas/saldo de uma coluna). */
async function calcularPeriodo(f, req) {
	const [linhas, planos] = await Promise.all([somarMovimento(f, req), buscarPlanos()]);
	const colunas = ['00'];
	const arvore = montarArvore(linhas, planos, { colunas, todosPlanos: f.todosPlanos }).map((p) => ({
		...p, entradas: p.entradas[0], saidas: p.saidas[0], saldo: p.saldo[0],
	}));
	const [t] = totaisPorColuna(linhas, colunas);
	return { data_inicial: f.ini, data_final: f.fim, totais: { entradas: t.entradas, saidas: t.saidas, resultado: t.resultado }, planos: arvore };
}

/** Ano: { ano, meses: [{ mes, entradas, saidas, resultado }], totais, planos } (planos com 12 valores). */
async function calcularAno(f, req) {
	const [linhas, planos] = await Promise.all([somarMovimento(f, req), buscarPlanos()]);
	const colunas = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
	const meses = totaisPorColuna(linhas, colunas).map(({ coluna, ...t }) => ({ mes: coluna, ...t }));
	const soma = (campo) => r2(meses.reduce((s, m) => s + m[campo], 0));
	return {
		ano: f.ano,
		meses,
		totais: { entradas: soma('entradas'), saidas: soma('saidas'), resultado: soma('resultado') },
		planos: montarArvore(linhas, planos, { colunas, todosPlanos: f.todosPlanos }),
	};
}

/** Códigos das contas consideradas (para o quadro de contas, com saldo_contas.movimentoConciliado). */
async function contasDoFiltro(f, req) {
	const linhas = await db_financeiro.query(
		`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, c.TIPO_CONTA tipo, c.FILIAL filial, c.ATIVA ativa FROM ${FIN()}.ct_mvto c WHERE ${await condicaoContas(f, req)} ORDER BY c.NOME`,
		{ replacements: { tipoConta: f.tipoConta, filial: f.filial }, type: QueryTypes.SELECT });
	return linhas.map((c) => ({ codigo: Number(c.codigo), nome: c.nome, tipo: c.tipo, filial: Number(c.filial) || 0, ativa: c.ativa === 'S' }));
}

module.exports = {
	ErroParametro, ErroAcesso, lerFiltros, calcularPeriodo, calcularAno, contasDoFiltro, montarArvore, totaisPorColuna, compararCodigo,
	_limparCache: () => { rateioExiste = new Map(); },
};
