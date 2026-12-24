const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const demonstrativo = require('./demonstrativo_anual');
const { ErroLote } = require('./lote');

/*
 * Contábil > DRE contábil: a demonstração do resultado pelos lançamentos contábeis. O desktop não tem (o DRE gerencial,
 * do financeiro, é outro). Decisões 11 e 12 em docs/contabil/balanco_dre_encerramento/01_levantamento.md.
 *
 *   - linhas configuráveis (contabil_dre_linha e contabil_dre_conta), um cadastro para todas as empresas:
 *     CONTAS soma as contas da linha; SUBTOTAL soma todas as linhas de contas acima dele;
 *   - conta sintética soma as analíticas abaixo dela; cada analítica entra só na linha da conta configurada mais próxima
 *     dela no plano (a mesma regra do demonstrativo anual), e uma conta só pode estar em uma linha;
 *   - valor = créditos − débitos dos LANÇAMENTOS (receita positiva, despesa negativa), sem apuração e encerramento
 *     (TIPO_LANCAMENTO A e E). O sinal não vem da natureza do plano, que costuma estar errada nas receitas;
 *   - período: o mês, de janeiro até o mês (acumulado) ou o ano inteiro, ao lado do mesmo período do ano anterior;
 *   - conta de resultado com valor fora das linhas é devolvida em `fora`: o resultado da DRE não a inclui.
 */

const TIPOS = { CONTAS: 'Contas', SUBTOTAL: 'Subtotal' };
const PERIODOS = { mes: 'Mês', acumulado: 'Acumulado no ano', anual: 'Ano inteiro' };
const MAX_NOME = 120;
const MAX_CONTAS = 200;

/** Modelo pronto, na ordem do art. 187 da Lei 6.404/1976. Sem contas: cada cliente liga as do seu plano. */
const MODELO = [
	['CONTAS', 'Receita bruta de vendas e serviços'],
	['CONTAS', 'Deduções, abatimentos e impostos sobre vendas'],
	['SUBTOTAL', 'Receita líquida'],
	['CONTAS', 'Custo das mercadorias e dos serviços vendidos'],
	['SUBTOTAL', 'Lucro bruto'],
	['CONTAS', 'Despesas com vendas'],
	['CONTAS', 'Receitas financeiras'],
	['CONTAS', 'Despesas financeiras'],
	['CONTAS', 'Despesas gerais e administrativas'],
	['CONTAS', 'Outras despesas operacionais'],
	['SUBTOTAL', 'Lucro ou prejuízo operacional'],
	['CONTAS', 'Outras receitas'],
	['CONTAS', 'Outras despesas'],
	['SUBTOTAL', 'Resultado antes do imposto de renda'],
	['CONTAS', 'Imposto de renda e contribuição social'],
	['CONTAS', 'Participações'],
	['SUBTOTAL', 'Lucro ou prejuízo líquido do período'],
].map(([tipo, nome]) => ({ tipo, nome }));

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction, type) => principal.query(sql, { replacements, transaction, type });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const reais = (c) => Math.round(c) / 100 + 0;
const invalido = (problemas) => new ErroLote('invalido', problemas.join(' '), { erros: problemas });

// ---------------------------------------------------------------------------------------------------------------------
// Linhas (configuração)

const planoPorCodigo = async () => new Map((await balancete.planoDoBalancete({ todas: true })).map((c) => [c.codigo, c]));

/** Linhas em ordem, com as contas. `id` limita a uma linha; `ordem` é a posição (1, 2, 3...). */
async function lerLinhas({ id = 0, plano = null, transaction } = {}) {
	const [linhas, vinculos, oPlano] = await Promise.all([
		consultar('SELECT ID id, TIPO tipo, TRIM(NOME) nome FROM contabil_dre_linha ORDER BY SEQUENCIA, ID', {}, transaction),
		consultar('SELECT ID_LINHA linha, ID_CONTA conta FROM contabil_dre_conta WHERE ID_LINHA > 0 AND ID_CONTA > 0 ORDER BY ID', {}, transaction),
		plano ? Promise.resolve(plano) : planoPorCodigo(),
	]);
	return linhas.map((l, i) => {
		const tipo = TIPOS[l.tipo] ? l.tipo : 'CONTAS';
		const contas = tipo === 'SUBTOTAL' ? [] : vinculos.filter((v) => Number(v.linha) === Number(l.id)).map((v) => {
			const c = oPlano.get(Number(v.conta));
			if (!c) return { conta: Number(v.conta), cod_contabil: '', nome: `Conta ${v.conta} (não existe mais no plano)`, sintetica: false, resultado: false, existe: false };
			return { conta: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.ana_sin === 'S', resultado: c.tipo === 'R', existe: true };
		});
		return { id: Number(l.id), ordem: i + 1, tipo, tipo_texto: TIPOS[tipo], nome: l.nome || TIPOS[tipo], contas };
	}).filter((l) => !id || l.id === id);
}

async function lerLinhaOuFalhar(id, transaction) {
	const codigo = inteiro(id);
	const [linha] = codigo > 0 ? await lerLinhas({ id: codigo, transaction }) : [];
	if (!linha) throw new ErroLote('nao_encontrado', 'Linha do DRE não encontrada.');
	return linha;
}

/** GET /contabil_dre/linhas — as linhas com as contas, e as contas de resultado que não estão em nenhuma. */
async function listarLinhas() {
	const plano = await planoPorCodigo();
	const linhas = await lerLinhas({ plano });
	const dono = donoDasContas(linhas, plano);
	const livres = [...plano.values()].filter((c) => c.tipo === 'R' && c.ana_sin !== 'S' && c.ativa && !dono.has(c.codigo)).sort(balancete.comparar)
		.map((c) => ({ conta: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome }));
	return { data: linhas, tipos: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })), contas_livres: livres };
}

/** Confere os dados da linha; lança ErroLote('invalido') com a lista completa dos problemas. */
async function validarLinha(corpo, { id = 0, transaction } = {}) {
	const b = corpo || {};
	const problemas = [];
	const tipo = String(b.tipo ?? '').toUpperCase();
	if (!Object.keys(TIPOS).includes(tipo)) problemas.push('Escolha o tipo da linha (contas ou subtotal).');
	// A coluna é utf8 de 3 bytes (MySQL 5.6): o que não cabe nela sai
	const nome = String(b.nome ?? '').replace(/[\u{10000}-\u{10FFFF}]/gu, '').replace(/\s+/g, ' ').trim();
	if (!nome) problemas.push('Informe o nome da linha.');
	if (nome.length > MAX_NOME) problemas.push(`O nome da linha tem até ${MAX_NOME} caracteres.`);
	let contas = [];
	if (tipo === 'CONTAS') {
		const lista = [...new Set((Array.isArray(b.contas) ? b.contas : []).map(inteiro))];
		if (lista.some((c) => !(c > 0))) problemas.push('Há conta inválida na lista.');
		contas = lista.filter((c) => c > 0);
		if (contas.length > MAX_CONTAS) problemas.push(`A linha tem até ${MAX_CONTAS} contas.`);
		else if (contas.length) {
			const existentes = new Map((await consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, TRIM(NOME) nome, TIPO_CONTA tipo FROM plano_contabil WHERE CODIGO IN (:contas)', { contas }, transaction))
				.map((l) => [Number(l.codigo), l]));
			const rotulo = (c) => { const x = existentes.get(c); return x ? [x.cod, x.nome].filter(Boolean).join(' ') : `Conta ${c}`; };
			const faltam = contas.filter((c) => !existentes.has(c));
			if (faltam.length) problemas.push(`Conta(s) que não existe(m) no plano contábil: ${faltam.join(', ')}.`);
			for (const c of contas) {
				if (existentes.has(c) && existentes.get(c).tipo !== 'R') problemas.push(`A conta ${rotulo(c)} não é de resultado: só elas entram no DRE.`);
			}
			const usadas = await consultar(`SELECT c.ID_CONTA conta, TRIM(l.NOME) nome FROM contabil_dre_conta c JOIN contabil_dre_linha l ON l.ID = c.ID_LINHA
				WHERE c.ID_CONTA IN (:contas) AND l.ID <> :id`, { contas, id }, transaction);
			for (const u of usadas) problemas.push(`A conta ${rotulo(Number(u.conta))} já está na linha "${u.nome}": uma conta só pode estar em uma linha.`);
		}
	}
	if (problemas.length) throw invalido(problemas);
	return { tipo, nome, contas };
}

async function gravarContas(id, contas, transaction) {
	await executar('DELETE FROM contabil_dre_conta WHERE ID_LINHA = :id', { id }, transaction);
	if (contas.length) await executar('INSERT INTO contabil_dre_conta (ID_LINHA, ID_CONTA) VALUES :linhas', { linhas: contas.map((c) => [id, c]) }, transaction);
}

/** Trava as linhas e roda a gravação; duas pessoas gravando a mesma conta ao mesmo tempo viram 422, e não erro. */
async function gravando(acao) {
	try {
		return await principal.transaction(async (transaction) => {
			await consultar('SELECT ID FROM contabil_dre_linha FOR UPDATE', {}, transaction);
			return acao(transaction);
		});
	} catch (erro) {
		if (erro && erro.name === 'SequelizeUniqueConstraintError') throw invalido(['Uma das contas acabou de ser usada em outra linha. Recarregue a tela.']);
		throw erro;
	}
}

async function inserirLinha({ tipo, nome, sequencia }, transaction) {
	const [id] = await executar(`INSERT INTO contabil_dre_linha (SEQUENCIA, TIPO, NOME, DATA_CADASTRO, DATA_ALTERACAO)
		VALUES (:sequencia, :tipo, :nome, NOW(), NOW())`, { sequencia, tipo, nome }, transaction, QueryTypes.INSERT);
	return Number(id);
}

/** POST /contabil_dre/linhas — inclui no fim da ordem. */
const incluirLinha = (corpo) => gravando(async (transaction) => {
	const d = await validarLinha(corpo, { transaction });
	const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQUENCIA), 0) seq FROM contabil_dre_linha', {}, transaction);
	const id = await inserirLinha({ ...d, sequencia: Number(seq) + 1 }, transaction);
	await gravarContas(id, d.contas, transaction);
	return lerLinhaOuFalhar(id, transaction);
});

/** POST /contabil_dre/linhas/modelo — cria as linhas do modelo; só com o cadastro vazio. */
const criarModelo = () => gravando(async (transaction) => {
	const [{ qtd }] = await consultar('SELECT COUNT(*) qtd FROM contabil_dre_linha', {}, transaction);
	if (Number(qtd)) throw new ErroLote('em_uso', 'O DRE já tem linhas. O modelo pronto só pode ser usado com o cadastro vazio.');
	for (const [i, l] of MODELO.entries()) await inserirLinha({ ...l, sequencia: i + 1 }, transaction);
	return lerLinhas({ transaction });
});

/** PUT /contabil_dre/linhas/:id — { antes, depois }. */
const alterarLinha = (idBruto, corpo) => gravando(async (transaction) => {
	const antes = await lerLinhaOuFalhar(idBruto, transaction);
	const d = await validarLinha(corpo, { id: antes.id, transaction });
	await executar('UPDATE contabil_dre_linha SET TIPO = :tipo, NOME = :nome, DATA_ALTERACAO = NOW() WHERE ID = :id', { id: antes.id, tipo: d.tipo, nome: d.nome }, transaction);
	await gravarContas(antes.id, d.contas, transaction);
	return { antes, depois: await lerLinhaOuFalhar(antes.id, transaction) };
});

/** DELETE /contabil_dre/linhas/:id — exclui a linha; as contas dela ficam livres. */
const excluirLinha = (idBruto) => gravando(async (transaction) => {
	const linha = await lerLinhaOuFalhar(idBruto, transaction);
	await gravarContas(linha.id, [], transaction);
	await executar('DELETE FROM contabil_dre_linha WHERE ID = :id', { id: linha.id }, transaction);
	return linha;
});

/** PUT /contabil_dre/linhas/ordem — { ids } com todas as linhas. Devolve as que mudaram de posição. */
const ordenarLinhas = (corpo) => gravando(async (transaction) => {
	const ids = (Array.isArray(corpo && corpo.ids) ? corpo.ids : []).map(inteiro);
	const atuais = await lerLinhas({ transaction });
	if (ids.length !== atuais.length || new Set(ids).size !== ids.length || !atuais.every((l) => ids.includes(l.id))) {
		throw invalido(['As linhas mudaram ou a ordem veio incompleta. Recarregue a tela.']);
	}
	const mudaram = [];
	for (const [i, id] of ids.entries()) {
		const linha = atuais.find((l) => l.id === id);
		await executar('UPDATE contabil_dre_linha SET SEQUENCIA = :seq WHERE ID = :id', { seq: i + 1, id }, transaction);
		if (linha.ordem !== i + 1) mudaram.push({ id, nome: linha.nome, antes: linha.ordem, depois: i + 1 });
	}
	return mudaram;
});

/** Linha como vai para o log de alterações. */
const paraLog = (l) => ({ ordem: l.ordem, tipo: l.tipo_texto, nome: l.nome, contas: l.contas.map((c) => [c.cod_contabil, c.nome].filter(Boolean).join(' ')).join('; ') });

// ---------------------------------------------------------------------------------------------------------------------
// DRE

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial) > 0 ? inteiro(q.filial) : 0;
	let empresa = null;
	if (!filial) problemas.push('Escolha a empresa.');
	else {
		empresa = await balancete.empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const periodo = q.periodo === undefined || q.periodo === '' ? 'acumulado' : String(q.periodo);
	if (!Object.keys(PERIODOS).includes(periodo)) problemas.push('Período inválido (mês, acumulado ou anual).');
	const mes = periodo === 'anual' ? 12 : inteiro(q.mes);
	if (!(mes >= 1 && mes <= 12)) problemas.push('Informe o mês (1 a 12).');
	if (problemas.length) throw invalido(problemas);
	return { filial, empresa, exercicio, periodo, de: periodo === 'mes' ? mes : 1, ate: mes };
}

/** Movimento de cada conta no período, em centavos com o crédito positivo: Map(conta → { atual, anterior }). */
async function movimentoDoPeriodo({ filial, exercicio, de, ate }) {
	const parte = (coluna, sinal) => `SELECT ${coluna} conta, lo.EXERCICIO ano, ${sinal}m.VALOR valor
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial AND lo.EXERCICIO IN (:ano, :ano - 1) AND lo.COMPETENCIA BETWEEN :de AND :ate
		AND COALESCE(m.TIPO_LANCAMENTO, 'D') NOT IN ('A', 'E') AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.conta, SUM(IF(x.ano = :ano, x.valor, 0)) atual, SUM(IF(x.ano = :ano, 0, x.valor)) anterior
		FROM (${parte('m.LIG_ID_DEBITO', '-')} UNION ALL ${parte('m.LIG_ID_CREDITO', '')}) x GROUP BY x.conta`, { filial, ano: exercicio, de, ate });
	const centavos = (v) => Math.round((Number(v) || 0) * 100);
	return new Map(linhas.map((l) => [Number(l.conta), { atual: centavos(l.atual), anterior: centavos(l.anterior) }]));
}

/** Linha de cada analítica: Map(conta → id da linha). */
const donoDasContas = (linhas, plano) => demonstrativo.linhaDasAnaliticas(linhas.filter((l) => l.tipo === 'CONTAS').map((l) => ({ ...l, tipo: 'C' })), plano);

const zero = () => ({ atual: 0, anterior: 0 });
const somar = (a, b) => ({ atual: a.atual + b.atual, anterior: a.anterior + b.anterior });
/** Valores para a tela, com a variação sobre o ano anterior (null quando não há com o que comparar). */
const saida = (v) => ({
	valor: reais(v.atual), anterior: reais(v.anterior),
	variacao: v.anterior ? Math.round(((v.atual - v.anterior) / Math.abs(v.anterior)) * 1000) / 10 : null,
});

/** Monta o DRE a partir dos dados lidos, sem banco. */
function montar({ linhas, plano, movimento }) {
	const dono = donoDasContas(linhas, plano);
	const contas = new Map(linhas.map((l) => [l.id, []]));
	const fora = [];
	let geral = zero();
	for (const [codigo, v] of movimento) {
		const c = plano.get(codigo);
		if (!c || c.tipo !== 'R' || (!v.atual && !v.anterior)) continue;
		geral = somar(geral, v);
		const item = { conta: codigo, cod_contabil: c.cod_contabil, nome: c.nome, ...saida(v), v };
		if (dono.has(codigo)) contas.get(dono.get(codigo)).push(item);
		else fora.push({ ...item, motivo: c.ana_sin === 'S' ? 'lançamento em conta sintética' : 'sem linha no DRE' });
	}
	const semBruto = (lista) => lista.sort(balancete.comparar).map(({ v, ...x }) => x);
	let acumulado = zero();
	const resultado = linhas.map((l) => {
		const base = { id: l.id, ordem: l.ordem, tipo: l.tipo, nome: l.nome };
		if (l.tipo === 'SUBTOTAL') return { ...base, ...saida(acumulado), contas: [] };
		const dela = contas.get(l.id);
		const total = dela.reduce((t, x) => somar(t, x.v), zero());
		acumulado = somar(acumulado, total);
		return { ...base, ...saida(total), contas: semBruto(dela) };
	});
	return {
		linhas: resultado,
		totais: { dre: saida(acumulado), contas: saida(geral), fora: saida(fora.reduce((t, x) => somar(t, x.v), zero())) },
		fora: semBruto(fora),
	};
}

/** Provisório: algum mês do período aberto, ou sem competência depois do último encerrado. Período vazio não recebe a marca. */
function provisorio(situacoes, { de, ate }, temValor) {
	const meses = Array.from({ length: ate - de + 1 }, (_, i) => de + i);
	if (meses.some((m) => situacoes.get(m) === 'A')) return true;
	const encerrados = meses.filter((m) => situacoes.get(m) === 'E');
	if (!encerrados.length) return temValor;
	return Math.max(...encerrados) < ate;
}

function textoPeriodo({ periodo, de, ate }, ano) {
	const dois = (m) => String(m).padStart(2, '0');
	if (periodo === 'anual') return `Exercício ${ano}`;
	return de === ate ? `${dois(ate)}/${ano}` : `${dois(de)} a ${dois(ate)}/${ano}`;
}

/** GET /contabil_dre — o DRE com os filtros (filial, exercicio, mes, periodo). */
async function consultarDre(req, q) {
	const f = await lerFiltros(req, q);
	const [plano, movimento, situacoes, situacoesAntes] = await Promise.all([
		planoPorCodigo(), movimentoDoPeriodo(f),
		balancete.situacoesDoExercicio(f.filial, f.exercicio), balancete.situacoesDoExercicio(f.filial, f.exercicio - 1),
	]);
	const linhas = await lerLinhas({ plano });
	const valores = [...movimento.values()];
	const coluna = (ano, status, chave) => ({ texto: textoPeriodo(f, ano), provisorio: provisorio(status, f, valores.some((v) => v[chave] !== 0)) });
	return {
		empresa: f.empresa, exercicio: f.exercicio, mes: f.ate, periodo: f.periodo, periodo_texto: PERIODOS[f.periodo], de: f.de, ate: f.ate,
		atual: coluna(f.exercicio, situacoes, 'atual'), anterior: coluna(f.exercicio - 1, situacoesAntes, 'anterior'),
		sem_linhas: !linhas.length, sem_contas: linhas.length > 0 && !linhas.some((l) => l.contas.length),
		...montar({ linhas, plano, movimento }),
	};
}

/** GET /contabil_dre/opcoes — empresas liberadas, empresa e competência iniciais e os períodos. */
async function opcoes(req) {
	const base = await balancete.opcoes(req);
	return {
		empresas: base.empresas, filial_inicial: base.filial_inicial, competencia_inicial: base.competencia_inicial, hoje: base.hoje,
		periodos: Object.entries(PERIODOS).map(([valor, texto]) => ({ valor, texto })),
	};
}

module.exports = {
	TIPOS, PERIODOS, MODELO, lerLinhas, listarLinhas, validarLinha, incluirLinha, criarModelo, alterarLinha, excluirLinha, ordenarLinhas, paraLog,
	lerFiltros, montar, provisorio, textoPeriodo, consultarDre, opcoes, ErroLote,
};
