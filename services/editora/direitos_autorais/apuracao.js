const c = require('../comum');
const regras = require('./regras');

/*
 * Editora > Direitos autorais > Apuração (SAX desktop: u_consultaApuracaoDireitosAutorais.pas,
 * u_cadastroApuracaoDireitosAutorais.pas e u_dm_direitosautorais.pas; permissão 475). Uma apuração (direitosautorais_ordem)
 * junta as notas emitidas num período e grava, por parcela a receber, produto e autor, a base de cálculo e o percentual
 * do autor (direitosautorais_apurados). A comissão (comissao.js) consome esses itens.
 *
 * Entram as notas não canceladas, com produtos, de transação marcada "Comissão de direitos autorais", com título a
 * receber e produto que tenha autor (publico.autores_edicao_produto). A parcela já apurada não entra de novo.
 *
 * Diferenças de propósito em relação ao desktop:
 *   - a conta da base é a mesma ao apurar e ao refazer (regras.js, basePorParcela);
 *   - com um produto escolhido, só os itens dele são apurados (o desktop trazia os outros produtos da mesma nota);
 *   - produto em mais de uma linha da nota soma as linhas (o desktop ficava só com a primeira);
 *   - refazer mantém a empresa da apuração (o desktop gravava sempre a empresa 1);
 *   - tudo numa transação.
 */

const LIMITE_DESCRICAO = 100;
const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();
const soma = (coluna, condicao = '') => `(SELECT IFNULL(SUM(${coluna}), 0) FROM ${PRI()}.direitosautorais_apurados a WHERE a.LIG_ID_ORDEM = o.ID_ORDEM${condicao})`;
const QTD = (condicao = '') => `(SELECT COUNT(*) FROM ${PRI()}.direitosautorais_apurados a WHERE a.LIG_ID_ORDEM = o.ID_ORDEM${condicao})`;
const VALOR = 'a.VALOR_BASE * a.PERC_COMIS / 100';

/* ---------- Listagem ---------- */

const campos = () => ({
	codigo: { rotulo: 'Código', grupo: 'Apuração', tipo: 'numero', sql: 'o.ID_ORDEM' },
	descricao: { rotulo: 'Descrição', grupo: 'Apuração', tipo: 'texto', sql: 'o.DESCRICAO' },
	empresa: { rotulo: 'Empresa', grupo: 'Apuração', tipo: 'lista', sql: 'o.LIG_ID_FILIAL' },
	data_cadastro: { rotulo: 'Data da apuração', grupo: 'Apuração', tipo: 'data', sql: c.DATA('o.DATA_CADASTRO') },
	inicio: { rotulo: 'Início das emissões', grupo: 'Período', tipo: 'data', sql: c.DATA('o.DATA_FATUR_INICIAL') },
	fim: { rotulo: 'Fim das emissões', grupo: 'Período', tipo: 'data', sql: c.DATA('o.DATA_FATUR_FINAL') },
	produto: { rotulo: 'Produto', grupo: 'Apuração', tipo: 'texto', sql: "IFNULL(p.DESCRICAO, '')" },
	itens: { rotulo: 'Itens apurados', grupo: 'Valores', tipo: 'numero', sql: QTD() },
	valor: { rotulo: 'Direitos apurados', grupo: 'Valores', tipo: 'numero', sql: soma(VALOR) },
	pendentes: { rotulo: 'Itens sem comissão', grupo: 'Valores', tipo: 'numero', sql: QTD(' AND a.LIG_ID_COMIS = 0') },
});

const colunas = () => ({
	codigo: { rotulo: 'Cód.', grupo: 'Apuração', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
	descricao: { rotulo: 'Descrição', grupo: 'Apuração', tipo: 'apuracao', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
	inicio: { rotulo: 'Emissões de', grupo: 'Período', tipo: 'data', padrao: true, dado: 'inicio', ordem: 'inicio' },
	fim: { rotulo: 'até', grupo: 'Período', tipo: 'data', padrao: true, dado: 'fim', ordem: 'fim' },
	itens: { rotulo: 'Itens', grupo: 'Valores', tipo: 'numero', padrao: true, dado: 'itens', ordem: 'itens' },
	base: { rotulo: 'Base de cálculo', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'base', ordem: 'base' },
	valor: { rotulo: 'Direitos apurados', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
	pendentes: { rotulo: 'Sem comissão', grupo: 'Valores', tipo: 'numero', padrao: true, dado: 'pendentes', ordem: 'pendentes' },
	data_cadastro: { rotulo: 'Apurada em', grupo: 'Apuração', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
	empresa: { rotulo: 'Empresa', grupo: 'Apuração', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
	produto: { rotulo: 'Produto', grupo: 'Apuração', tipo: 'texto', dado: 'produto_nome', ordem: 'produto' },
});

const ORDENACOES = {
	codigo: 'o.ID_ORDEM', descricao: 'o.DESCRICAO', inicio: 'o.DATA_FATUR_INICIAL', fim: 'o.DATA_FATUR_FINAL', data_cadastro: 'o.DATA_CADASTRO',
	empresa: 'empresa_nome', produto: 'produto_nome', itens: 'itens', base: 'base', valor: 'valor', pendentes: 'pendentes',
};

const ATALHOS = [
	{ nome: 'Com itens sem comissão', definicao: { op: 'E', itens: [{ campo: 'pendentes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Apuradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

const basico = (l) => ({
	codigo: Number(l.codigo), descricao: String(l.descricao || '').trim(), empresa: Number(l.empresa) || 0, empresa_nome: l.empresa_nome || '',
	inicio: l.inicio || '', fim: l.fim || '', data_cadastro: l.data_cadastro || '', produto: Number(l.produto) || 0, produto_nome: l.produto_nome || '',
	itens: Number(l.itens) || 0, pendentes: Number(l.pendentes) || 0, base: Number(l.base) || 0, valor: regras.r2(l.valor),
});

const def = {
	alias: 'o', chave: 'ID_ORDEM', busca: ['o.DESCRICAO', 'p.DESCRICAO'], campos, colunas, ORDENACOES, basico, ordemPadrao: 'o.ID_ORDEM DESC',
	filtros: (q, where, repl) => {
		c.periodo(where, repl, 'o.DATA_CADASTRO', 'cadastro', { de: q.data_inicio, ate: q.data_fim });
		if (Number(q.empresa) > 0) { where.push('o.LIG_ID_FILIAL = :empresa'); repl.empresa = Number(q.empresa); }
		if (q.situacao === 'PENDENTE') where.push(`${QTD(' AND a.LIG_ID_COMIS = 0')} > 0`);
		if (q.situacao === 'COMISSIONADA') where.push(`${QTD(' AND a.LIG_ID_COMIS = 0')} = 0 AND ${QTD()} > 0`);
	},
	from: () => `${PRI()}.direitosautorais_ordem o
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = o.LIG_ID_FILIAL
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = o.PRODUTO_ID AND o.PRODUTO_ID > 0`,
	select: () => `o.ID_ORDEM AS codigo, o.DESCRICAO AS descricao, o.LIG_ID_FILIAL AS empresa, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL) AS empresa_nome,
		${c.DATA('o.DATA_FATUR_INICIAL')} AS inicio, ${c.DATA('o.DATA_FATUR_FINAL')} AS fim, ${c.DATA('o.DATA_CADASTRO')} AS data_cadastro,
		o.PRODUTO_ID AS produto, TRIM(p.DESCRICAO) AS produto_nome, ${QTD()} AS itens, ${QTD(' AND a.LIG_ID_COMIS = 0')} AS pendentes,
		${soma('a.VALOR_BASE')} AS base, ${soma(VALOR)} AS valor`,
};

const listar = (q, { extras, restricao }) => c.listar(q, c.comRestricao(def, restricao), { extras });

/** Apuração liberada ao usuário (404 fora disso). */
async function ler(id, { restricao = '', transaction = null } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE o.ID_ORDEM = :id${restricao}`, { id: Number(id) || 0 }, transaction);
	if (!l) throw c.erro(404, 'Apuração não encontrada.');
	return basico(l);
}

/* ---------- Itens apurados ---------- */

const RECEBIDO = 'r.VALOR_PAGO > 0';

const item = (l) => ({
	id: Number(l.id), apuracao: Number(l.apuracao), fatura: Number(l.fatura), numero_nf: Number(l.numero_nf) || 0, emissao: l.emissao || '', cliente: Number(l.cliente) || 0, cliente_nome: l.cliente_nome || '',
	produto: Number(l.produto), produto_nome: l.produto_nome || '', autor: Number(l.autor), autor_nome: l.autor_nome || '', projeto: Number(l.projeto) || 0,
	atividade: Number(l.atividade) || 0, titulo: Number(l.titulo), documento: String(l.documento || '').trim(), parcela: Number(l.parcela),
	vencimento: l.vencimento || '', pagamento: l.pagamento || '', recebido: Number(l.recebido) === 1 ? 'S' : 'N', base: Number(l.base) || 0, percentual: Number(l.percentual) || 0,
	valor: regras.r2((Number(l.base) * Number(l.percentual)) / 100), comissao_vendedor: Number(l.comissao_vendedor) || 0, desconto: Number(l.desconto) || 0, comissao: Number(l.comissao) || 0,
});

/** Itens apurados com a nota, o título, o produto e o autor (`where` sobre a, n, r). */
async function itens(where, repl, { transaction = null, ordem = 'a.FATURA_ID, a.PRODUTO_ID, a.AUTOR_ID, a.PARCELA' } = {}) {
	const linhas = await c.b.consultar(`SELECT a.ID AS id, a.LIG_ID_ORDEM AS apuracao, a.FATURA_ID AS fatura, n.NUMERO_NF AS numero_nf, ${c.DATA('n.DATA_EMISSAO')} AS emissao,
			n.CODIGO_CLI_FOR AS cliente, TRIM(cl.NOME) AS cliente_nome, a.PRODUTO_ID AS produto, TRIM(p.DESCRICAO) AS produto_nome, a.AUTOR_ID AS autor, TRIM(f.RAZAO_SOCIAL) AS autor_nome,
			a.PROJETO_ID AS projeto, a.ATIVIDADE_ID AS atividade, a.RECEB_ID AS titulo, r.DOCUMENTO AS documento, a.PARCELA AS parcela, ${c.DATA('r.VENCIMENTO')} AS vencimento,
			${c.DATA('r.DATA_PGTO')} AS pagamento, IFNULL(${RECEBIDO}, 0) AS recebido, a.VALOR_BASE AS base, a.PERC_COMIS AS percentual,
			a.VALOR_COMISSAO_VENDEDOR AS comissao_vendedor, a.VALOR_DESCONTO_PRODUTO AS desconto, a.LIG_ID_COMIS AS comissao
		FROM ${PRI()}.direitosautorais_apurados a
		LEFT JOIN ${PRI()}.cad_nf n ON n.CODIGO = a.FATURA_ID
		LEFT JOIN ${FIN()}.ct_receb r ON r.CODIGO = a.RECEB_ID
		LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = n.CODIGO_CLI_FOR
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = a.PRODUTO_ID
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = a.AUTOR_ID
		WHERE ${where} ORDER BY ${ordem}`, repl, transaction);
	return linhas.map(item);
}

function totais(lista) {
	const total = (filtro) => regras.r2(lista.filter(filtro).reduce((s, i) => s + i.valor, 0));
	return { itens: lista.length, base: regras.r2(lista.reduce((s, i) => s + i.base, 0)), valor: total(() => true), recebido: total((i) => i.recebido === 'S'), aberto: total((i) => i.recebido !== 'S') };
}

async function detalhe(id, { restricao, recebidas = false } = {}) {
	const apuracao = await ler(id, { restricao });
	const lista = await itens(`a.LIG_ID_ORDEM = :id${recebidas ? ` AND ${RECEBIDO}` : ''}`, { id: apuracao.codigo });
	return { ...apuracao, itens_apurados: lista, totais: totais(lista) };
}

/* ---------- Apurar ---------- */

function validarPeriodo({ inicio, fim }) {
	const p = { inicio: c.data(inicio), fim: c.data(fim) };
	const erros = [];
	if (!p.inicio) erros.push('Informe a data inicial da emissão das notas.');
	if (!p.fim) erros.push('Informe a data final da emissão das notas.');
	if (p.inicio && p.fim && p.inicio > p.fim) erros.push('A data inicial é maior que a final.');
	if (erros.length) throw c.erro(422, erros.join(' '), erros);
	return p;
}

const sn = (coluna) => `IFNULL(p.${coluna}, 'N')`;

/** Parcelas já apuradas (menos as que estão sendo refeitas). Tabela derivada: lida uma vez só, pois não há índice pelo título. */
const JA_APURADOS = () => `(SELECT DISTINCT RECEB_ID, PRODUTO_ID, AUTOR_ID, PARCELA FROM ${PRI()}.direitosautorais_apurados
			WHERE NOT (LIG_ID_ORDEM = :refazendo AND LIG_ID_COMIS = 0))`;

/**
 * O que falta apurar no período: uma linha por nota, produto, autor e parcela, com a base calculada.
 * `refazendo`: código da apuração cujos itens sem comissão serão substituídos (por isso contam como não apurados).
 */
async function calcular({ empresa, inicio, fim, produto = 0, refazendo = 0 }, t = null) {
	if (!await c.temColuna('principal', 'transacoes', 'COMISSAO_DIREITOSAUTORAIS') || !await c.temColuna('publico', 'cad_prod', 'EDICAO_CONSIDERAR_IMPOSTOS')) {
		throw c.erro(409, 'Este banco ainda não tem os campos dos direitos autorais: atualize o banco pelo MaestriaTech desktop ou peça ao suporte.');
	}
	const linhas = await c.b.consultar(`
		SELECT n.CODIGO AS fatura_id, n.NUMERO_NF AS numero_nf, ${c.DATA('n.DATA_EMISSAO')} AS emissao, m.PRODUTO AS produto_id, TRIM(p.DESCRICAO) AS produto, a.AUTOR_ID AS autor_id,
			TRIM(f.RAZAO_SOCIAL) AS autor, a.COMISSAO AS perc_comis, IFNULL(p.PROJETO, 0) AS projeto_id, IFNULL(p.ATIVIDADE, 0) AS atividade_id, r.CODIGO AS receb_id,
			TRIM(r.DOCUMENTO) AS documento, r.PARCELA AS parcela, m.valor_produto, m.valor_desconto,
			${sn('EDICAO_CONSIDERAR_COMISSAO_VENDEDOR')} AS considera_comissao, ${sn('EDICAO_CONSIDERAR_DESCONTOS')} AS considera_descontos, ${sn('EDICAO_CONSIDERAR_IMPOSTOS')} AS considera_impostos,
			(SELECT IFNULL(SUM(t.VALOR_ICMS), 0) FROM ${PRI()}.mvto_tributos t WHERE t.CHAVE_MVTO = n.CODIGO AND t.PRODUTO = m.PRODUTO AND t.PROD_SERV = 'P') AS valor_icms,
			(SELECT IFNULL(SUM(v.COMIS_PROD), 0) FROM ${PRI()}.vend_nf v WHERE v.COD_NF = n.CODIGO AND v.COMIS_PROD > 0) AS comissao_vendedor,
			(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.CHAVE_MVTO = n.CODIGO) AS parcelas,
			(SELECT COUNT(DISTINCT x.PRODUTO) FROM ${PRI()}.mvto_produtos x WHERE x.CHAVE_MVTO = n.CODIGO AND x.TIPO = 'F') AS produtos_nota
		FROM ${PRI()}.cad_nf n
		JOIN ${PRI()}.transacoes tr ON tr.CODIGO = n.TRANSACAO AND tr.FILIAL = n.FILIAL AND tr.COMISSAO_DIREITOSAUTORAIS = 'S'
		JOIN (SELECT mp.CHAVE_MVTO, mp.PRODUTO, SUM(mp.TOTAL) AS valor_produto, SUM(mp.VALOR_DESCONTO) AS valor_desconto
			FROM ${PRI()}.mvto_produtos mp JOIN ${PRI()}.cad_nf nn ON nn.CODIGO = mp.CHAVE_MVTO
			WHERE mp.TIPO = 'F' AND nn.FILIAL = :empresa AND nn.DATA_EMISSAO BETWEEN :inicio AND :fim GROUP BY mp.CHAVE_MVTO, mp.PRODUTO) m ON m.CHAVE_MVTO = n.CODIGO
		JOIN (SELECT PRODUTO_ID, AUTOR_ID, MAX(COMISSAO) AS COMISSAO FROM ${PUB()}.autores_edicao_produto WHERE AUTOR_ID > 0 GROUP BY PRODUTO_ID, AUTOR_ID) a ON a.PRODUTO_ID = m.PRODUTO
		JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = n.CODIGO
		LEFT JOIN ${JA_APURADOS()} ja ON ja.RECEB_ID = r.CODIGO AND ja.PRODUTO_ID = m.PRODUTO AND ja.AUTOR_ID = a.AUTOR_ID AND ja.PARCELA = r.PARCELA
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = a.AUTOR_ID
		WHERE n.FILIAL = :empresa AND n.DATA_EMISSAO BETWEEN :inicio AND :fim AND n.CANCELADA <> 'S' AND n.TOTAL_PRODUTOS > 0
			${produto ? 'AND m.PRODUTO = :produto' : ''}
			AND ja.RECEB_ID IS NULL
		ORDER BY n.DATA_EMISSAO, n.CODIGO, m.PRODUTO, a.AUTOR_ID, r.PARCELA`, { empresa, inicio, fim, produto, refazendo }, t);
	return regras.linhasApuradas(linhas);
}

function resumo(linhas) {
	const valor = (l) => (l.base * Number(l.perc_comis)) / 100;
	const autores = new Map();
	for (const l of linhas) {
		const a = autores.get(l.autor_id) || { autor: Number(l.autor_id), nome: l.autor, itens: 0, base: 0, valor: 0 };
		autores.set(l.autor_id, { ...a, itens: a.itens + 1, base: regras.r2(a.base + l.base), valor: a.valor + valor(l) });
	}
	return {
		notas: new Set(linhas.map((l) => l.fatura_id)).size, itens: linhas.length, base: regras.r2(linhas.reduce((s, l) => s + l.base, 0)),
		valor: regras.r2(linhas.reduce((s, l) => s + valor(l), 0)),
		autores: [...autores.values()].map((a) => ({ ...a, valor: regras.r2(a.valor) })).sort((x, z) => z.valor - x.valor),
	};
}

/** Simulação do período, sem gravar: o resumo e as linhas (até 300 na tela). */
async function previa(filtros) {
	const linhas = await calcular({ ...filtros, ...validarPeriodo(filtros) });
	return {
		...resumo(linhas),
		linhas: linhas.slice(0, 300).map((l) => ({
			numero_nf: Number(l.numero_nf), emissao: l.emissao, produto: Number(l.produto_id), produto_nome: l.produto, autor_nome: l.autor, documento: l.documento, parcela: Number(l.parcela),
			base: l.base, percentual: Number(l.perc_comis), valor: regras.r2((l.base * Number(l.perc_comis)) / 100),
		})),
	};
}

const LOTE_INSERT = 200;

async function gravarItens(t, ordem, linhas) {
	for (let i = 0; i < linhas.length; i += LOTE_INSERT) {
		const bloco = linhas.slice(i, i + LOTE_INSERT).map((l) => [ordem, l.fatura_id, l.projeto_id, l.atividade_id, l.receb_id, l.produto_id, l.autor_id, l.parcela, l.base, Number(l.perc_comis), 'N', 0, l.comissao_vendedor, l.desconto]);
		await c.b.executar(`INSERT INTO ${PRI()}.direitosautorais_apurados (LIG_ID_ORDEM, FATURA_ID, PROJETO_ID, ATIVIDADE_ID, RECEB_ID, PRODUTO_ID, AUTOR_ID, PARCELA, VALOR_BASE, PERC_COMIS,
			GEROU_COMISSAO, LIG_ID_COMIS, VALOR_COMISSAO_VENDEDOR, VALOR_DESCONTO_PRODUTO) VALUES :bloco`, { bloco }, t);
	}
}

const descricaoPadrao = ({ inicio, fim }) => `${c.dataLog(inicio)} a ${c.dataLog(fim)}`;

// Duas apurações ao mesmo tempo gravariam as mesmas parcelas: uma espera a outra
async function comTrava(t, rotina) {
	const nome = `${PRI()}_apuracao_direitos`.replace(/`/g, '').slice(0, 64);
	const [r] = await c.b.consultar('SELECT GET_LOCK(:nome, 20) AS ok', { nome }, t);
	if (Number(r && r.ok) !== 1) throw c.erro(409, 'Outra apuração está sendo gravada agora. Tente de novo em instantes.');
	try { return await rotina(); } finally { await c.b.consultar('SELECT RELEASE_LOCK(:nome)', { nome }, t).catch(() => {}); }
}

async function criar(corpo) {
	const p = { empresa: Number(corpo.empresa) || 0, produto: Number(corpo.produto) || 0, ...validarPeriodo(corpo) };
	const descricao = c.texto(corpo.descricao) || descricaoPadrao(p);
	if (descricao.length > LIMITE_DESCRICAO) throw c.erro(422, `A descrição tem até ${LIMITE_DESCRICAO} caracteres.`);
	return c.b.emTransacao(null, (t) => comTrava(t, async () => {
		const linhas = await calcular(p, t);
		if (!linhas.length) throw c.erro(422, 'Não há nada a apurar no período: as notas já foram apuradas ou não têm produto com autor e título a receber.');
		const id = await c.b.inserir(`INSERT INTO ${PRI()}.direitosautorais_ordem (DESCRICAO, DATA_FATUR_INICIAL, DATA_FATUR_FINAL, DATA_CADASTRO, LIG_ID_FILIAL, PRODUTO_ID)
			VALUES (:descricao, :inicio, :fim, :hoje, :empresa, :produto)`, { ...p, descricao, hoje: c.b.agora().data }, t);
		await gravarItens(t, id, linhas);
		return ler(id, { transaction: t });
	}));
}

/** Refaz a apuração: os itens que ainda não viraram comissão são recalculados; os outros ficam. */
async function refazer(id, { restricao } = {}) {
	return c.b.emTransacao(null, (t) => comTrava(t, async () => {
		const antes = await ler(id, { restricao, transaction: t });
		const linhas = await calcular({ ...antes, refazendo: antes.codigo }, t);
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_apurados WHERE LIG_ID_ORDEM = :id AND LIG_ID_COMIS = 0`, { id: antes.codigo }, t);
		await gravarItens(t, antes.codigo, linhas);
		const hoje = c.b.agora().data;
		const descricao = `${antes.descricao.replace(/, Recalculado em .*$/, '')}, Recalculado em ${c.dataLog(hoje)}`.slice(0, LIMITE_DESCRICAO);
		await c.b.executar(`UPDATE ${PRI()}.direitosautorais_ordem SET DESCRICAO = :descricao, DATA_CADASTRO = :hoje WHERE ID_ORDEM = :id`, { id: antes.codigo, descricao, hoje }, t);
		return { antes, depois: await ler(antes.codigo, { transaction: t }) };
	}));
}

/** Exclui as apurações, tudo ou nada: com item já usado em comissão, nenhuma sai (409 com a lista). */
async function excluir(ids, { restricao } = {}) {
	return c.b.emTransacao(null, async (t) => {
		const lista = [];
		for (const id of ids) lista.push(await ler(id, { restricao, transaction: t }));
		const bloqueados = lista.filter((a) => a.pendentes < a.itens);
		if (bloqueados.length) {
			throw c.erro(409, `Já existe comissão gerada para: ${bloqueados.map((a) => `${a.codigo} - ${a.descricao}`).join('; ')}. Exclua a comissão antes. Nada foi excluído.`, { bloqueados });
		}
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_apurados WHERE LIG_ID_ORDEM IN (:ids)`, { ids }, t);
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_ordem WHERE ID_ORDEM IN (:ids)`, { ids }, t);
		return lista;
	});
}

/* ---------- Itens duplicados ---------- */

/**
 * Itens repetidos (mesma nota, projeto, atividade, título, produto, autor e parcela) em qualquer apuração. Fica o que já
 * tem comissão ou, sem nenhum, o mais recente; os outros sem comissão são os que podem sair.
 */
async function duplicados(restricao = '', t = null) {
	const linhas = await c.b.consultar(`SELECT a.ID AS id, a.LIG_ID_COMIS AS comissao, CONCAT_WS('|', a.FATURA_ID, a.PROJETO_ID, a.ATIVIDADE_ID, a.RECEB_ID, a.PRODUTO_ID, a.AUTOR_ID, a.PARCELA) AS chave
		FROM ${PRI()}.direitosautorais_apurados a
		JOIN ${PRI()}.direitosautorais_ordem o ON o.ID_ORDEM = a.LIG_ID_ORDEM${restricao}
		JOIN (SELECT FATURA_ID, PROJETO_ID, ATIVIDADE_ID, RECEB_ID, PRODUTO_ID, AUTOR_ID, PARCELA FROM ${PRI()}.direitosautorais_apurados
			WHERE AUTOR_ID > 0 GROUP BY FATURA_ID, PROJETO_ID, ATIVIDADE_ID, RECEB_ID, PRODUTO_ID, AUTOR_ID, PARCELA HAVING COUNT(*) > 1) d
			ON d.FATURA_ID = a.FATURA_ID AND d.PROJETO_ID = a.PROJETO_ID AND d.ATIVIDADE_ID = a.ATIVIDADE_ID AND d.RECEB_ID = a.RECEB_ID AND d.PRODUTO_ID = a.PRODUTO_ID AND d.AUTOR_ID = a.AUTOR_ID AND d.PARCELA = a.PARCELA
		ORDER BY a.LIG_ID_COMIS > 0 DESC, a.ID DESC`, {}, t);
	const mantidos = new Set();
	const sobras = linhas.filter((l) => {
		const primeiro = !mantidos.has(l.chave);
		mantidos.add(l.chave);
		return !primeiro && !Number(l.comissao);
	}).map((l) => Number(l.id));
	return sobras.length ? itens('a.ID IN (:sobras)', { sobras }, { transaction: t }) : [];
}

async function removerDuplicados(restricao = '') {
	return c.b.emTransacao(null, async (t) => {
		const lista = await duplicados(restricao, t);
		if (lista.length) await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_apurados WHERE ID IN (:ids) AND LIG_ID_COMIS = 0`, { ids: lista.map((i) => i.id) }, t);
		return lista;
	});
}

/* ---------- Relatório ---------- */

const AGRUPAR = { nenhum: null, cliente: ['cliente', 'cliente_nome'], autor: ['autor', 'autor_nome'], emissao: ['emissao', 'emissao'] };

/** Itens apurados para o relatório, com o grupo de cada um (relatorioApuracaoDireitosAutorais do desktop). */
async function relatorio(q, restricao = '') {
	const where = [`a.LIG_ID_ORDEM IN (SELECT o.ID_ORDEM FROM ${PRI()}.direitosautorais_ordem o WHERE 1 = 1${restricao})`];
	const repl = {};
	for (const [chave, coluna] of [['apuracao', 'a.LIG_ID_ORDEM'], ['cliente', 'n.CODIGO_CLI_FOR'], ['autor', 'a.AUTOR_ID'], ['produto', 'a.PRODUTO_ID']]) {
		if (Number(q[chave]) > 0) { where.push(`${coluna} = :${chave}`); repl[chave] = Number(q[chave]); }
	}
	c.periodo(where, repl, `(SELECT o.DATA_CADASTRO FROM ${PRI()}.direitosautorais_ordem o WHERE o.ID_ORDEM = a.LIG_ID_ORDEM)`, 'apurada', { de: q.apuracao_inicio, ate: q.apuracao_fim });
	c.periodo(where, repl, 'n.DATA_EMISSAO', 'emissao', { de: q.emissao_inicio, ate: q.emissao_fim });
	const agrupar = AGRUPAR[q.agrupar] === undefined ? 'nenhum' : q.agrupar;
	const campos_ = AGRUPAR[agrupar];
	const ordem = { nenhum: '', cliente: 'cliente_nome, ', autor: 'autor_nome, ', emissao: 'n.DATA_EMISSAO, ' }[agrupar];
	const lista = await itens(where.join(' AND '), repl, { ordem: `${ordem}n.DATA_EMISSAO, a.FATURA_ID, a.PRODUTO_ID, a.AUTOR_ID, a.PARCELA` });
	const data = lista.map((i) => ({ ...i, grupo: campos_ ? (agrupar === 'emissao' ? `Emissão ${c.dataLog(i.emissao)}` : `${i[campos_[0]]} - ${i[campos_[1]]}`) : '' }));
	return { total: data.length, agrupar, data, totais: totais(lista) };
}

const ROTULOS = { descricao: 'Descrição', empresa_nome: 'Empresa', inicio: 'Início das emissões', fim: 'Fim das emissões', produto_nome: 'Produto', itens: 'Itens apurados', base: 'Base de cálculo', valor: 'Direitos apurados' };
const paraLog = (a) => (a ? {
	descricao: a.descricao, empresa_nome: a.empresa_nome, inicio: c.dataLog(a.inicio), fim: c.dataLog(a.fim), produto_nome: a.produto_nome, itens: a.itens, base: c.moedaLog(a.base), valor: c.moedaLog(a.valor),
} : null);

/** Opções do filtro avançado. */
const opcoes = async () => ({ empresa: await c.b.consultar(`SELECT FILIAL AS valor, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) AS texto FROM ${PRI()}.empresas ORDER BY FILIAL`) });

module.exports = {
	campos, colunas, ATALHOS, ROTULOS, opcoes, listar, ler, itens, totais, detalhe, previa, criar, refazer, excluir, duplicados, removerDuplicados, relatorio, paraLog, descricaoPadrao, RECEBIDO,
};
