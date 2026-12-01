const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const filiaisUsuario = require('../../../utils/filiais_usuario');
const regrasVenda = require('../../../controllers/vendas/pedido_venda_parametros');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras da impressão de pedidos em lote: estrutura do banco, visibilidade (as permissões de imprimir e de ver os de
 * outros vendedores), listagem com os filtros do desktop e os dados dos relatórios do lote.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;
const dataIso = (v) => {
	if (!v) return '';
	if (v instanceof Date && Number.isNaN(v.getTime())) return ''; // 0000-00-00 do MySQL
	const s = v instanceof Date ? v.toISOString() : String(v);
	return s.startsWith('0000') || s.startsWith('1899') || s.startsWith('1900') ? '' : s.slice(0, 10);
};
const texto = (v) => String(v ?? '').trim();
// Telefones de preenchimento do desktop ("(  )    -", "(00)0000-0000") ficam em branco
const telefone = (v) => { const t = texto(v); const d = t.replace(/\D/g, ''); return d.length >= 8 && /[1-9]/.test(d) ? t : ''; };
const nome = (codigo, nomeTexto) => (Number(codigo) ? `${codigo} - ${texto(nomeTexto) || '(não encontrado)'}` : '');

/* ---------- estrutura do banco ---------- */

const OPCIONAIS = ['IMPRESSO', 'LOTE_PED', 'LIG_ID_CURSO', 'TIPO_PEDIDO', 'STATUS', 'ID_INTERNA', 'PEDIDO_PARCEIRO_PRECODE', 'TECNICO_EXECUCAO_OS_ID', 'TECNICO_ORCAMENTO_OS_ID'];
const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura() {
	const colunasCanais = Object.values(t.CANAIS).map((c) => c.coluna);
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS coluna FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cad_orca'
		AND COLUMN_NAME IN (:colunas)`, { pri: semCrase(PRI()), colunas: [...OPCIONAIS, ...colunasCanais] });
	const tem = new Set(linhas.map((l) => l.coluna));
	return {
		tem: (coluna) => tem.has(coluna),
		canais: Object.entries(t.CANAIS).filter(([, c]) => tem.has(c.coluna)).map(([chave]) => chave),
	};
}
/** Colunas opcionais de cad_orca (lidas uma vez por empresa): { tem(coluna), canais }. */
function estrutura() {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura().catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/* ---------- visibilidade ---------- */

const FASE_ABERTA = (a) => `(${a}.SITUACAO IN ('EA', 'RE') OR (${a}.SITUACAO = 'CA' AND ${a}.DATA_PEDIDO <= '1900-01-01'))`;
const FASE_PEDIDO = (a) => `(${a}.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM') OR (${a}.SITUACAO = 'CA' AND ${a}.DATA_PEDIDO > '1900-01-01'))`;
const PERMISSOES = {
	imprimirAbertos: '017.09', outrosAbertos: '017.13',
	imprimirPedidos: '019.08', outrosPedidos: '019.09',
};

/**
 * O que o usuário pode imprimir, como a impressão do registro no desktop: os em aberto (orçamentos, OS, contratos e
 * devoluções) com 017.09 e os que já são pedido com 019.08; sem "ver de outros vendedores" da fase (017.13 / 019.09),
 * só aqueles em que é o vendedor ou um dos técnicos. Mais as empresas e setores liberados (PERMISSAO_FILIAL_SETOR).
 * Devolve { sql, repl } ou null quando o usuário não pode imprimir nada.
 */
async function visibilidade(req, e) {
	const pode = (codigo) => helper.verificarPermissao(codigo, req.userId);
	const [abertos, pedidos, outrosAbertos, outrosPedidos] = await Promise.all([
		pode(PERMISSOES.imprimirAbertos), pode(PERMISSOES.imprimirPedidos), pode(PERMISSOES.outrosAbertos), pode(PERMISSOES.outrosPedidos),
	]);
	if (!abertos && !pedidos) return null;
	const tecnicos = ['TECNICO_EXECUCAO_OS_ID', 'TECNICO_ORCAMENTO_OS_ID'].filter((c) => e.tem(c)).map((c) => ` OR c.${c} = :usuario`).join('');
	const meus = `(c.VENDEDOR = :usuario${tecnicos})`;
	const fase = (sql, outros) => `(${sql}${outros ? '' : ` AND ${meus}`})`;
	const partes = [];
	if (abertos) partes.push(fase(FASE_ABERTA('c'), outrosAbertos));
	if (pedidos) partes.push(fase(FASE_PEDIDO('c'), outrosPedidos));
	const onde = [`(${partes.join(' OR ')})`];
	const visivel = await regrasVenda.visibilidade(req, 'c');
	if (visivel) onde.push(visivel.replace(/^ AND /, ''));
	return { sql: onde.join(' AND '), repl: { usuario: Number(req.userId) || 0 } };
}

/* ---------- listagem ---------- */

const DE_PEDIDOS = (e) => `${PRI()}.cad_orca c
	LEFT JOIN ${PUB()}.cad_clie cc ON cc.CODIGO = c.CLIENTE
	LEFT JOIN ${PUB()}.cad_vend cv ON cv.CODIGO = c.VENDEDOR
	${e.tem('STATUS') ? `LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0` : 'LEFT JOIN (SELECT NULL AS DESCRICAO) st ON 1 = 0'}
	${e.tem('TIPO_PEDIDO') ? `LEFT JOIN ${PUB()}.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0` : 'LEFT JOIN (SELECT NULL AS TIPO) tp ON 1 = 0'}`;

/* Filtros da tela, como o ExibirDados do desktop (com os valores em parâmetros). */
function condicoes(f, e, vis, q = {}) {
	const where = ['c.CODIGO <> 0', vis.sql];
	const repl = { ...vis.repl, situacoes: f.situacoes };
	where.push('c.SITUACAO IN (:situacoes)');
	const tipos = t.TIPOS[f.tipo].tipos;
	if (tipos.length) { where.push('c.TIPO IN (:tipos)'); repl.tipos = tipos; }
	// O desktop deixava as matrículas (contratos do pedagógico) fora dos orçamentos/pedidos e das OS
	if (['pedidos', 'os'].includes(f.tipo) && e.tem('LIG_ID_CURSO')) where.push('COALESCE(c.LIG_ID_CURSO, 0) = 0');
	if (f.impresso !== 'todos' && e.tem('IMPRESSO')) where.push(f.impresso === 'S' ? "c.IMPRESSO = 'S'" : "COALESCE(c.IMPRESSO, 'N') <> 'S'");
	if (f.empresa === 'nenhuma') where.push('c.FILIAL = 0');
	else if (f.empresa) { where.push('c.FILIAL = :empresa'); repl.empresa = f.empresa; }
	const colunaData = f.data === 'cadastro' ? 'c.DATA_CADASTRO' : 'c.DATA_PEDIDO';
	if (f.de) { where.push(`${colunaData} >= :de`); repl.de = f.de; }
	if (f.ate) { where.push(`${colunaData} <= :ate`); repl.ate = f.ate; }
	if (f.lote && e.tem('LOTE_PED')) { where.push('c.LOTE_PED = :lote'); repl.lote = f.lote; }
	if (f.tipo_pedido && e.tem('TIPO_PEDIDO')) { where.push('c.TIPO_PEDIDO = :tipo_pedido'); repl.tipo_pedido = f.tipo_pedido; }
	if (f.status && e.tem('STATUS')) { where.push('c.STATUS = :status'); repl.status = f.status; }
	if (f.vendedor) { where.push('c.VENDEDOR = :vendedor'); repl.vendedor = f.vendedor; }
	if (f.canal && e.canais.includes(f.canal)) {
		const canal = t.CANAIS[f.canal];
		where.push(canal.numerica ? `COALESCE(c.${canal.coluna}, 0) > 0` : `c.${canal.coluna} = 'S'`);
	}
	if (f.pronta_entrega) where.push("c.PRONTA_ENTREGA = 'S'");
	if (f.destacados) where.push("c.DESTACAR = 'S'");
	if (f.com_contrato) where.push("(c.COM_CONTRATO = 'S' OR c.COM_CORTESIA = 'S' OR c.COM_GARANTIA = 'S')");
	f.texto.split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = ['cc.NOME', 'cc.APELIDO', 'cv.NOME', 'c.CONTATO', ...(e.tem('ID_INTERNA') ? ['c.ID_INTERNA'] : [])].map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`c.CODIGO = :n${i}`, `c.CLIENTE = :n${i}`, `c.VENDEDOR = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, c.CODIGO ${direcao}`;
	} catch (erro) { /* ordem inválida: a do desktop */ }
	return 'c.DATA_APROV DESC, c.HORA_APROV DESC, c.CODIGO'; // como o desktop: os aprovados mais recentes primeiro
}

const SELECAO = (e) => `c.CODIGO, c.FILIAL, c.TIPO, c.SITUACAO, c.DATA_CADASTRO, c.DATA_PEDIDO, c.PREVISAO_ENTREGA, c.CLIENTE, c.CONTATO, c.VENDEDOR,
	c.TOTAL_PRODUTOS, c.TOTAL_SERVICOS, c.DESC_PROD, c.DESC_SERV, c.TOTAL_GERAL, c.PESO_LIQUIDO,
	${e.tem('ID_INTERNA') ? 'c.ID_INTERNA' : "'' AS ID_INTERNA"}, ${e.tem('IMPRESSO') ? 'c.IMPRESSO' : "'' AS IMPRESSO"},
	${e.tem('LOTE_PED') ? 'c.LOTE_PED' : '0 AS LOTE_PED'}, ${e.tem('STATUS') ? 'c.STATUS' : '0 AS STATUS'}, ${e.tem('TIPO_PEDIDO') ? 'c.TIPO_PEDIDO' : '0 AS TIPO_PEDIDO'},
	TRIM(cc.NOME) AS nome_cliente, TRIM(cc.APELIDO) AS apelido_cliente, TRIM(cv.NOME) AS nome_vendedor, TRIM(st.DESCRICAO) AS nome_status, TRIM(tp.TIPO) AS nome_tipo_pedido`;

/** Linha de cad_orca no formato da grid e da prévia. */
function resumo(l) {
	return {
		codigo: Number(l.CODIGO), filial: Number(l.FILIAL) || 0, tipo: String(l.TIPO || ''), texto_tipo: t.TIPOS_DOCUMENTO[l.TIPO] || '',
		situacao: l.SITUACAO, texto_situacao: t.SITUACOES[l.SITUACAO] || l.SITUACAO, id_interna: texto(l.ID_INTERNA),
		data_cadastro: dataIso(l.DATA_CADASTRO), data_pedido: dataIso(l.DATA_PEDIDO), previsao_entrega: dataIso(l.PREVISAO_ENTREGA),
		cliente: Number(l.CLIENTE) || 0, texto_cliente: nome(l.CLIENTE, l.nome_cliente), apelido_cliente: texto(l.apelido_cliente), contato: texto(l.CONTATO),
		vendedor: Number(l.VENDEDOR) || 0, texto_vendedor: nome(l.VENDEDOR, l.nome_vendedor),
		total_produtos: r2(l.TOTAL_PRODUTOS), total_servicos: r2(l.TOTAL_SERVICOS), descontos: r2((Number(l.DESC_PROD) || 0) + (Number(l.DESC_SERV) || 0)),
		total: r2(l.TOTAL_GERAL), peso: r2(l.PESO_LIQUIDO), impresso: l.IMPRESSO === 'S', texto_impresso: l.IMPRESSO === 'S' ? 'Sim' : 'Não',
		lote: Number(l.LOTE_PED) || 0, texto_status: nome(l.STATUS, l.nome_status), texto_tipo_pedido: nome(l.TIPO_PEDIDO, l.nome_tipo_pedido),
	};
}

/** Listagem: { total, total_geral, data }. null quando o usuário não pode imprimir nada. */
async function listar(req, q = {}) {
	const e = await estrutura();
	const vis = await visibilidade(req, e);
	if (!vis) return null;
	const f = regras.filtros(q);
	const cond = condicoes(f, e, vis, q);
	const [soma] = await b.consultar(`SELECT COUNT(*) AS total, SUM(c.TOTAL_GERAL) AS total_geral FROM ${DE_PEDIDOS(e)} WHERE ${cond.where}`, cond.repl);
	const total = Number(soma.total);
	if (q.somente_total === '1') return { total };
	if (q.somente_codigos === '1') {
		const linhas = await b.consultar(`SELECT c.CODIGO FROM ${DE_PEDIDOS(e)} WHERE ${cond.where} ORDER BY ${ordem(q)} LIMIT ${t.LIMITE_IMPRESSAO + 1}`, cond.repl);
		return { total, codigos: linhas.map((l) => Number(l.CODIGO)) };
	}
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${SELECAO(e)} FROM ${DE_PEDIDOS(e)} WHERE ${cond.where} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return { total, total_geral: r2(soma.total_geral), data: linhas.map(resumo) };
}

/** Opções da tela: empresas liberadas ao usuário e os canais que o banco tem. */
async function opcoes(req) {
	const e = await estrutura();
	const permitidas = await filiaisUsuario.permitidas(req);
	const empresas = await b.consultar(`SELECT FILIAL AS filial, TRIM(NOME_REDUZ) AS nome FROM ${PRI()}.empresas WHERE SITUACAO = 'A' ORDER BY FILIAL`).catch(() => []);
	return {
		empresas: empresas.filter((x) => !permitidas || permitidas.includes(Number(x.filial))).map((x) => ({ valor: Number(x.filial), texto: `${String(x.filial).padStart(2, '0')} - ${x.nome}` })),
		canais: e.canais.map((c) => ({ valor: c, texto: t.CANAIS[c].rotulo })),
		tem_impresso: e.tem('IMPRESSO'), tem_lote: e.tem('LOTE_PED'),
	};
}

/**
 * Dos códigos pedidos, os que o usuário pode imprimir (na ordem da lista). Erro 404 com os que não existem ou estão
 * fora da visibilidade (o usuário não pode imprimir o que não vê na tela).
 */
async function visiveis(req, codigos) {
	const e = await estrutura();
	const vis = await visibilidade(req, e);
	if (!vis) throw regras.erro(403, 'Você não tem permissão para imprimir orçamentos nem pedidos.');
	const linhas = await b.consultar(`SELECT c.CODIGO FROM ${PRI()}.cad_orca c WHERE c.CODIGO IN (:codigos) AND ${vis.sql}`, { ...vis.repl, codigos });
	const achados = new Set(linhas.map((l) => Number(l.CODIGO)));
	const fora = codigos.filter((c) => !achados.has(c));
	if (fora.length) throw regras.erro(404, `Pedido(s) não encontrado(s) ou fora do que você pode imprimir: ${fora.slice(0, 20).join(', ')}${fora.length > 20 ? '...' : ''}.`);
	return codigos;
}

/* ---------- dados dos relatórios ---------- */

/** Itens dos pedidos: Map pedido → { produtos, servicos }. Produtos na ordem do local do produto e da descrição, como o desktop. */
async function itensDos(codigos) {
	const mapa = new Map(codigos.map((c) => [c, { produtos: [], servicos: [] }]));
	const produtos = await b.consultar(`SELECT po.ORCAMENTO AS pedido, po.SEQUENCIA AS sequencia, po.PRODUTO AS codigo, TRIM(cp.DESCRICAO) AS descricao,
			TRIM(cp.NUM_ORIGINAL) AS referencia, TRIM(ps.LOCAL_PRODUTO) AS local, po.UNIDADE AS unidade, po.QUANTIDADE AS quantidade,
			po.QTDE_SEPARADA AS separada, po.UNITARIO AS unitario, po.DESCONTO AS desconto, po.TOTAL_LIQ AS total, cp.GRADE AS grade, TRIM(g.DESCRICAO) AS nome_grade
		FROM ${PRI()}.pro_orca po
		JOIN ${PRI()}.cad_orca c ON c.CODIGO = po.ORCAMENTO
		LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = po.PRODUTO
		LEFT JOIN ${PUB()}.grades g ON g.CODIGO = cp.GRADE AND cp.GRADE > 0
		LEFT JOIN ${PRI()}.prod_setor ps ON ps.PRODUTO = po.PRODUTO AND ps.SETOR = c.SETOR
		WHERE po.ORCAMENTO IN (:codigos) AND po.PRODUTO > 0
		ORDER BY po.ORCAMENTO, ps.LOCAL_PRODUTO, cp.DESCRICAO, po.SEQUENCIA`, { codigos });
	const servicos = await b.consultar(`SELECT so.ORCAMENTO AS pedido, so.SEQUENCIA AS sequencia, so.SERVICO AS codigo, TRIM(s.APLICACAO) AS descricao,
			so.QUANTIDADE AS quantidade, so.UNITARIO AS unitario, so.DESCONTO AS desconto
		FROM ${PRI()}.ser_orca so LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = so.SERVICO
		WHERE so.ORCAMENTO IN (:codigos) AND so.SERVICO > 0 ORDER BY so.ORCAMENTO, so.SEQUENCIA`, { codigos });
	for (const p of produtos) {
		(mapa.get(Number(p.pedido)) || {}).produtos?.push({
			sequencia: Number(p.sequencia), codigo: Number(p.codigo), descricao: texto(p.descricao), referencia: texto(p.referencia), local: texto(p.local),
			unidade: texto(p.unidade), quantidade: r4(p.quantidade), separada: r4(p.separada), unitario: r4(p.unitario), desconto: r2(p.desconto), total: r2(p.total),
			grade: Number(p.grade) || 0, nome_grade: texto(p.nome_grade),
		});
	}
	for (const s of servicos) {
		const quantidade = r4(s.quantidade);
		(mapa.get(Number(s.pedido)) || {}).servicos?.push({
			sequencia: Number(s.sequencia), codigo: Number(s.codigo), descricao: texto(s.descricao), quantidade, unitario: r4(s.unitario),
			desconto: r2(s.desconto), total: r2(quantidade * (Number(s.unitario) || 0) - (Number(s.desconto) || 0)),
		});
	}
	return mapa;
}

/** Tipo de recebimento da primeira parcela de cada pedido (o "Pagamento" do relatório do desktop): Map pedido → texto. */
async function recebimentosDos(codigos) {
	const linhas = await b.consultar(`SELECT po.ORCAMENTO AS pedido, TRIM(tr.NOME) AS nome FROM ${PRI()}.par_orca po
		JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = po.TIPO_RECEB
		WHERE po.ORCAMENTO IN (:codigos) ORDER BY po.ORCAMENTO, po.VENCIMENTO`, { codigos }).catch(() => []);
	const mapa = new Map();
	for (const l of linhas) if (!mapa.has(Number(l.pedido))) mapa.set(Number(l.pedido), texto(l.nome));
	return mapa;
}

/** Agrupamento por grade (o relatório "com grades" do desktop): [{ grade, nome, itens, quantidade, total }]. */
function grades(produtos) {
	const mapa = new Map();
	for (const p of produtos) {
		const g = mapa.get(p.grade) || { grade: p.grade, nome: p.nome_grade || (p.grade ? `Grade ${p.grade}` : 'Sem grade'), itens: [], quantidade: 0, total: 0 };
		g.itens.push(p);
		g.quantidade = r4(g.quantidade + p.quantidade);
		g.total = r2(g.total + p.total);
		mapa.set(p.grade, g);
	}
	return [...mapa.values()];
}

/**
 * Dados dos relatórios do lote (relação de pedidos, com grades e simplificado), na ordem dos códigos:
 * { empresas: {filial: {razao_social, cnpj}}, pedidos: [...], totais }.
 */
async function dadosImpressao(codigos) {
	const e = await estrutura();
	const cabecalhos = await b.consultar(`SELECT c.CODIGO, c.FILIAL, c.TIPO, c.SITUACAO, c.DATA_CADASTRO, c.DATA_PEDIDO, c.CLIENTE, c.CONTATO, c.VENDEDOR,
			c.ENDERECO_CLI, c.NUMERO_CLI, c.COMPLEMENTO_CLI, c.BAIRRO_CLI, c.CIDADE_CLI, c.ESTADO_CLI, c.CEP_CLI, c.VALOR_FRETE,
			c.TOTAL_PRODUTOS, c.TOTAL_SERVICOS, c.DESC_PROD, c.DESC_SERV, c.TOTAL_GERAL, c.PESO_LIQUIDO, c.TRANSPORTADORA,
			${e.tem('ID_INTERNA') ? 'c.ID_INTERNA' : "'' AS ID_INTERNA"}, ${e.tem('PEDIDO_PARCEIRO_PRECODE') ? 'c.PEDIDO_PARCEIRO_PRECODE' : "'' AS PEDIDO_PARCEIRO_PRECODE"},
			TRIM(cc.NOME) AS nome_cliente, TRIM(cc.APELIDO) AS apelido_cliente, TRIM(cc.CPF) AS documento, TRIM(cc.RG) AS inscricao,
			TRIM(cc.TELEFONE_COM) AS telefone, TRIM(cc.CELULAR) AS celular, TRIM(cv.NOME) AS nome_vendedor,
			TRIM(f.RAZAO_SOCIAL) AS nome_transportadora, TRIM(fp.DESCRICAO) AS forma_pagamento
		FROM ${PRI()}.cad_orca c
		LEFT JOIN ${PUB()}.cad_clie cc ON cc.CODIGO = c.CLIENTE
		LEFT JOIN ${PUB()}.cad_vend cv ON cv.CODIGO = c.VENDEDOR
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0
		LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
		WHERE c.CODIGO IN (:codigos)`, { codigos });
	const porCodigo = new Map(cabecalhos.map((c) => [Number(c.CODIGO), c]));
	const [itens, recebimentos] = await Promise.all([itensDos(codigos), recebimentosDos(codigos)]);
	const filiais = [...new Set(cabecalhos.map((c) => Number(c.FILIAL) || 0))];
	const linhasEmpresas = await b.consultar(`SELECT FILIAL AS filial, TRIM(RAZAO_SOCIAL) AS razao_social, TRIM(CNPJ) AS cnpj FROM ${PRI()}.empresas WHERE FILIAL IN (:filiais)`, { filiais: filiais.length ? filiais : [0] }).catch(() => []);
	const empresas = Object.fromEntries(linhasEmpresas.map((x) => [Number(x.filial), { razao_social: x.razao_social, cnpj: x.cnpj }]));
	const pedidos = codigos.filter((c) => porCodigo.has(c)).map((codigo) => {
		const c = porCodigo.get(codigo);
		const { produtos, servicos } = itens.get(codigo) || { produtos: [], servicos: [] };
		return {
			codigo, filial: Number(c.FILIAL) || 0, tipo: String(c.TIPO || ''), texto_tipo: t.TIPOS_DOCUMENTO[c.TIPO] || '', situacao: c.SITUACAO, texto_situacao: t.SITUACOES[c.SITUACAO] || c.SITUACAO,
			id_interna: texto(c.ID_INTERNA), pedido_precode: texto(c.PEDIDO_PARCEIRO_PRECODE), data_cadastro: dataIso(c.DATA_CADASTRO), data_pedido: dataIso(c.DATA_PEDIDO),
			cliente: { codigo: Number(c.CLIENTE) || 0, nome: texto(c.nome_cliente), apelido: texto(c.apelido_cliente), documento: texto(c.documento), inscricao: texto(c.inscricao),
				telefone: telefone(c.telefone), celular: telefone(c.celular), contato: texto(c.CONTATO),
				endereco: texto(c.ENDERECO_CLI), numero: texto(c.NUMERO_CLI), complemento: texto(c.COMPLEMENTO_CLI), bairro: texto(c.BAIRRO_CLI),
				cidade: texto(c.CIDADE_CLI), uf: texto(c.ESTADO_CLI), cep: texto(c.CEP_CLI) },
			vendedor: { codigo: Number(c.VENDEDOR) || 0, nome: texto(c.nome_vendedor) },
			transportadora: nome(c.TRANSPORTADORA, c.nome_transportadora), forma_pagamento: texto(c.forma_pagamento), recebimento: recebimentos.get(codigo) || '',
			frete: r2(c.VALOR_FRETE), total_produtos: r2(c.TOTAL_PRODUTOS), total_servicos: r2(c.TOTAL_SERVICOS),
			descontos: r2((Number(c.DESC_PROD) || 0) + (Number(c.DESC_SERV) || 0)), total: r2(c.TOTAL_GERAL), peso: r2(c.PESO_LIQUIDO),
			produtos, servicos, grades: grades(produtos),
		};
	});
	return {
		empresas, pedidos,
		totais: { pedidos: pedidos.length, total: r2(pedidos.reduce((s, p) => s + p.total, 0)), itens: pedidos.reduce((s, p) => s + p.produtos.length + p.servicos.length, 0) },
	};
}

/** Situação "impresso" dos pedidos (para o log): Map código → 'S' | 'N'. */
async function impressos(codigos, tr = null) {
	const e = await estrutura();
	if (!e.tem('IMPRESSO')) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO, IMPRESSO FROM ${PRI()}.cad_orca WHERE CODIGO IN (:codigos)`, { codigos }, tr);
	return new Map(linhas.map((l) => [Number(l.CODIGO), l.IMPRESSO === 'S' ? 'S' : 'N']));
}

module.exports = { estrutura, visibilidade, listar, opcoes, visiveis, dadosImpressao, impressos, grades, LIMITE_LISTA };
