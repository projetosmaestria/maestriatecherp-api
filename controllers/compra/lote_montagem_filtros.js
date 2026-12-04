const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compras e Estoque > Lotes de montagem (controllers/compra/lote_montagem.js).
 * A listagem é SQL direto sobre principal.cad_lote ("l"), com o setor de origem (principal.setores, "s", só quando
 * ORIGEM > 0) e o usuário que abriu (publico.cad_vend, "v"). Os produtos ficam em principal.pro_lote (QTDE e PRODUZIDO)
 * e os responsáveis em principal.resp_lote. Lote com ORIGEM = 0 é o lote automático do faturamento (parâmetro da
 * empresa "Montagem no faturamento"). Lote com cad_lote.AUTOMATICO preenchido foi gerado por uma rotina (serviço de
 * montagem, services/estoque/montagem.js): campo "rotina" e coluna "automatico". Mantenha CAMPOS e COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Montagem > 063
const PERMISSAO_CONSULTAR = '063.01';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const SITUACOES = { A: 'Aberto', F: 'Finalizado' };

const SQL = {
	SITUACAO: "CASE l.SITUACAO WHEN 'A' THEN 'Aberto' WHEN 'F' THEN 'Finalizado' ELSE l.SITUACAO END",
	ABERTURA: "IF(l.DATA_ABERTURA > '1900-01-01', DATE_FORMAT(l.DATA_ABERTURA, '%Y-%m-%d'), NULL)",
	FECHAMENTO: "IF(l.DATA_FECHAMENTO > '1900-01-01', DATE_FORMAT(l.DATA_FECHAMENTO, '%Y-%m-%d'), NULL)",
	DATA_FECHAMENTO: "IF(l.DATA_FECHAMENTO > '1900-01-01', l.DATA_FECHAMENTO, NULL)",
	USUARIO: "COALESCE(NULLIF(TRIM(v.NOME), ''), NULLIF(TRIM(v.APELIDO), ''), IF(l.USUARIO > 0, CONCAT('Colaborador ', l.USUARIO), NULL))",
	SETOR: "IF(l.ORIGEM > 0, COALESCE(NULLIF(TRIM(s.NOME), ''), CONCAT('Setor ', l.ORIGEM)), NULL)",
	ITENS: () => `(SELECT COUNT(*) FROM ${PRI()}.pro_lote pi WHERE pi.LOTE = l.CODIGO)`,
	QTDE_TOTAL: () => `(SELECT IFNULL(SUM(pq.QTDE), 0) FROM ${PRI()}.pro_lote pq WHERE pq.LOTE = l.CODIGO)`,
	QTDE_PRODUZIDA: () => `(SELECT IFNULL(SUM(pp.PRODUZIDO), 0) FROM ${PRI()}.pro_lote pp WHERE pp.LOTE = l.CODIGO)`,
	PERC: () => `(SELECT ROUND(100 * SUM(pc.PRODUZIDO) / NULLIF(SUM(pc.QTDE), 0), 1) FROM ${PRI()}.pro_lote pc WHERE pc.LOTE = l.CODIGO)`,
	PRODUTOS: () => `(SELECT GROUP_CONCAT(CONCAT(pr.PRODUTO, ' - ', TRIM(IFNULL(p.DESCRICAO, ''))) ORDER BY pr.ITEM SEPARATOR '; ')
		FROM ${PRI()}.pro_lote pr LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pr.PRODUTO WHERE pr.LOTE = l.CODIGO)`,
	RESPONSAVEIS: () => `(SELECT GROUP_CONCAT(COALESCE(NULLIF(TRIM(rv.NOME), ''), NULLIF(TRIM(rv.APELIDO), ''), r.ID_RESPONSAVEL) ORDER BY rv.NOME SEPARATOR ', ')
		FROM ${PRI()}.resp_lote r LEFT JOIN ${PUB()}.cad_vend rv ON rv.CODIGO = r.ID_RESPONSAVEL WHERE r.LOTE = l.CODIGO)`,
	PEDIDOS: () => `(SELECT GROUP_CONCAT(DISTINCT pd.PEDIDO ORDER BY pd.PEDIDO SEPARATOR ', ') FROM ${PRI()}.pro_lote pd WHERE pd.LOTE = l.CODIGO AND pd.PEDIDO > 0)`,
	PEDIDO_MAIOR: () => `(SELECT IFNULL(MAX(pm.PEDIDO), 0) FROM ${PRI()}.pro_lote pm WHERE pm.LOTE = l.CODIGO)`,
	CLIENTES: () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(c.NOME) SEPARATOR ', ') FROM ${PRI()}.pro_lote pk
		JOIN ${PRI()}.cad_orca o ON o.CODIGO = pk.PEDIDO JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE WHERE pk.LOTE = l.CODIGO AND pk.PEDIDO > 0)`,
	FATURAMENTOS: "NULLIF(CONCAT_WS(' · ', IF(l.FATUR_ENTRADA > 0, CONCAT('Entrada ', l.FATUR_ENTRADA), NULL), IF(l.FATUR_SAIDA > 0, CONCAT('Saída ', l.FATUR_SAIDA), NULL)), '')",
	PARCIAL: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pz WHERE pz.LOTE = l.CODIGO AND pz.PRODUZIDO > 0)
		AND EXISTS (SELECT 1 FROM ${PRI()}.pro_lote py WHERE py.LOTE = l.CODIGO AND py.PRODUZIDO < py.QTDE), 'S', 'N')`,
	COM_PRODUCAO: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.pro_lote px WHERE px.LOTE = l.CODIGO AND px.PRODUZIDO > 0), 'S', 'N')`,
	SEM_ITENS: () => `IF(NOT EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pw WHERE pw.LOTE = l.CODIGO), 'S', 'N')`,
	EMPRESA: 's.FILIAL',
};

/** Condições "tem um item/responsável com": usadas nos campos de lista que olham as tabelas filhas. */
const existeProduto = (lista) => `EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pf WHERE pf.LOTE = l.CODIGO AND pf.PRODUTO IN (${lista}))`;
const existeResponsavel = (lista) => `EXISTS (SELECT 1 FROM ${PRI()}.resp_lote rf WHERE rf.LOTE = l.CODIGO AND rf.ID_RESPONSAVEL IN (${lista}))`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Lote
		codigo: { rotulo: 'Nº do lote', grupo: 'Lote', tipo: 'numero', sql: 'l.CODIGO' },
		data_abertura: { rotulo: 'Data de abertura', grupo: 'Lote', tipo: 'data', sql: 'l.DATA_ABERTURA' },
		data_fechamento: { rotulo: 'Data de finalização', grupo: 'Lote', tipo: 'data', sql: SQL.DATA_FECHAMENTO },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'lista', valorTexto: true, sql: 'l.SITUACAO' },
		setor: { rotulo: 'Setor de origem', grupo: 'Lote', tipo: 'lista', sql: 'l.ORIGEM', semValor: '(l.ORIGEM IS NULL OR l.ORIGEM = 0)', ajuda: '"Sem valor" traz os lotes automáticos do faturamento (sem setor).' },
		empresa: { rotulo: 'Empresa do setor', grupo: 'Lote', tipo: 'lista', sql: SQL.EMPRESA, semValor: '(l.ORIGEM IS NULL OR l.ORIGEM = 0)' },
		usuario: { rotulo: 'Usuário (quem abriu)', grupo: 'Lote', tipo: 'lista', sql: 'l.USUARIO' },
		responsavel: { rotulo: 'Responsável', grupo: 'Lote', tipo: 'lista', sql: 'l.CODIGO', emLista: existeResponsavel, ajuda: 'Lotes que têm o colaborador entre os responsáveis.' },
		automatico: { rotulo: 'Lote automático do faturamento (sem setor)', grupo: 'Lote', tipo: 'sn', sql: "IF(l.ORIGEM > 0, 'N', 'S')" },
		com_faturamento: { rotulo: 'Com faturamento de entrada ou saída', grupo: 'Lote', tipo: 'sn', sql: "IF(l.FATUR_ENTRADA > 0 OR l.FATUR_SAIDA > 0, 'S', 'N')" },
		rotina: {
			rotulo: 'Gerado automaticamente por rotina', grupo: 'Lote', tipo: 'sn', sql: "IF(IFNULL(l.AUTOMATICO, '') <> '', 'S', 'N')",
			ajuda: 'Lotes abertos por uma rotina do sistema (ex.: produção automática na venda). A listagem os oculta por padrão: escolha "Mostrar" ou "Só automáticos" no filtro "Automáticos" da tela para vê-los.',
		},

		// Produtos
		produto: {
			rotulo: 'Produto', grupo: 'Produtos', tipo: 'lista', sql: 'l.CODIGO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			emLista: existeProduto, ajuda: 'Lotes que têm o produto entre os produtos a montar.',
		},
		pedido: { rotulo: 'Pedido de venda', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.PEDIDO_MAIOR(); }, ajuda: 'Nº do pedido ligado aos produtos do lote (com mais de um pedido, vale o maior; 0 = sem pedido).' },
		com_pedido: { rotulo: 'Com pedido de venda', grupo: 'Produtos', tipo: 'sn', get sql() { return `IF(${SQL.PEDIDO_MAIOR()} > 0, 'S', 'N')`; } },
		cliente: { rotulo: 'Cliente do pedido', grupo: 'Produtos', tipo: 'texto', get sql() { return SQL.CLIENTES(); } },
		itens: { rotulo: 'Quantidade de produtos (itens)', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.ITENS(); } },
		sem_itens: { rotulo: 'Sem produtos', grupo: 'Produtos', tipo: 'sn', get sql() { return SQL.SEM_ITENS(); } },
		qtde_total: { rotulo: 'Quantidade a montar (total)', grupo: 'Produção', tipo: 'numero', get sql() { return SQL.QTDE_TOTAL(); } },
		qtde_produzida: { rotulo: 'Quantidade produzida (total)', grupo: 'Produção', tipo: 'numero', get sql() { return SQL.QTDE_PRODUZIDA(); } },
		perc_produzido: { rotulo: '% produzido', grupo: 'Produção', tipo: 'numero', unidade: '%', get sql() { return SQL.PERC(); } },
		com_producao: { rotulo: 'Com produção (algum produto já produzido)', grupo: 'Produção', tipo: 'sn', get sql() { return SQL.COM_PRODUCAO(); } },
		producao_parcial: { rotulo: 'Com produção parcial', grupo: 'Produção', tipo: 'sn', get sql() { return SQL.PARCIAL(); }, ajuda: 'Algum produto já produzido e algum ainda por produzir (produção pelo MaestriaTech desktop).' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): data_hora, situacao_lote, setor_lote, produtos_lote. */
function colunas() {
	return {
		codigo: { rotulo: 'Lote', grupo: 'Lote', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		abertura: { rotulo: 'Abertura', grupo: 'Lote', tipo: 'data_hora', padrao: true, dado: 'data_abertura', ordem: 'data_abertura' },
		finalizacao: { rotulo: 'Finalização', grupo: 'Lote', tipo: 'data_hora', padrao: true, dado: 'data_fechamento', ordem: 'data_fechamento' },
		situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'situacao_lote', padrao: true, dado: 'situacao', ordem: 'situacao' },
		setor: { rotulo: 'Setor / empresa', grupo: 'Lote', tipo: 'setor_lote', padrao: true, dado: 'setor_nome', ordem: 'setor' },
		usuario: { rotulo: 'Usuário', grupo: 'Lote', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
		produtos: { rotulo: 'Produtos', grupo: 'Produtos', tipo: 'produtos_lote', padrao: true, dado: 'produtos', ordem: 'itens' },

		responsaveis: { rotulo: 'Responsáveis', grupo: 'Lote', tipo: 'texto', get sql() { return SQL.RESPONSAVEIS(); } },
		pedidos: { rotulo: 'Pedidos', grupo: 'Produtos', tipo: 'texto', get sql() { return SQL.PEDIDOS(); } },
		itens: { rotulo: 'Qtde de produtos (itens)', grupo: 'Produtos', tipo: 'numero', dado: 'itens', ordem: 'itens' },
		qtde_total: { rotulo: 'Qtde total a montar', grupo: 'Produção', tipo: 'quantidade', dado: 'qtde_total', ordem: 'qtde_total' },
		qtde_produzida: { rotulo: 'Qtde produzida', grupo: 'Produção', tipo: 'quantidade', dado: 'qtde_produzida', ordem: 'qtde_produzida' },
		perc_produzido: { rotulo: '% produzido', grupo: 'Produção', tipo: 'numero', unidade: '%', get sql() { return SQL.PERC(); } },
		hora_abertura: { rotulo: 'Hora da abertura', grupo: 'Lote', tipo: 'texto', dado: 'hora_abertura' },
		hora_fechamento: { rotulo: 'Hora da finalização', grupo: 'Lote', tipo: 'texto', dado: 'hora_fechamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Lote', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		faturamentos: { rotulo: 'Faturamentos', grupo: 'Lote', tipo: 'texto', sql: SQL.FATURAMENTOS },
		automatico: { rotulo: 'Automático (rotina)', grupo: 'Lote', tipo: 'sn', dado: 'automatico_sn' },
	};
}

const p2 = (n) => String(n).padStart(2, '0');

/** Filtros prontos (o do mês é calculado na hora). */
function atalhos(hoje = new Date()) {
	const ini = `${hoje.getFullYear()}-${p2(hoje.getMonth() + 1)}-01`;
	const fim = `${hoje.getFullYear()}-${p2(hoje.getMonth() + 1)}-${p2(hoje.getDate())}`;
	return [
		{ nome: 'Abertos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
		{ nome: 'Finalizados no mês', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }, { campo: 'data_fechamento', operador: 'entre', valor: [ini, fim] }] } },
		{ nome: 'Com produção parcial', definicao: { op: 'E', itens: [{ campo: 'producao_parcial', operador: 'sim' }] } },
	];
}

/** A tela não tem campos nem colunas restritos além da consulta (063.01). */
async function permitido() {
	return () => true;
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /lote_montagem/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar os lotes de montagem (063.01).' });
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, empresas, usuarios, responsaveis] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), IF(ATIVO = 'N', ' (inativo)', '')) texto FROM ${PRI()}.setores WHERE 1 = 1${condFilial} ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${condFilial} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) texto FROM ${PUB()}.cad_vend v
				WHERE v.CODIGO IN (SELECT DISTINCT USUARIO FROM ${PRI()}.cad_lote) ORDER BY 2`).catch(() => []),
			consultar(`SELECT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) texto FROM ${PUB()}.cad_vend v
				WHERE v.CODIGO IN (SELECT DISTINCT ID_RESPONSAVEL FROM ${PRI()}.resp_lote) ORDER BY 2`).catch(() => []),
		]);
		const opcoes = { situacao: doMapa(SITUACOES), setor: setores, empresa: empresas, usuario: usuarios, responsavel: responsaveis };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: atalhos() });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos lotes de montagem:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, atalhos, permitido, catalogo, SQL, SITUACOES, PERMISSAO_CONSULTAR };
