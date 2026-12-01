const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compras e Estoque > Requisições (controllers/compra/requisicoes.js). A listagem é
 * SQL direto sobre principal.movinterno ("r", TIPO_MOV 'Q'), com o requerente e o responsável (publico.cad_vend, "rq" e
 * "rp"), o setor requisitante (DESTINO, principal.setores "sd"), o setor da baixa (ORIGEM, gravado ao efetuar, "so") e
 * o centro de custo (principal.centro_custo, "cc"). Os produtos ficam em principal.prod_movint (quantidade na unidade
 * do item). Mantenha CAMPOS e COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > Movimentação interna > 053
const PERMISSAO_CONSULTAR = '053.01';
const PERMISSAO_CUSTO = '053.08';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

// Rótulos da web (o desktop mostrava "Aberto", "Efetuado", "Cancelado", "Aguardando entrada de saldo" e "Cancel.Efetuado")
const SITUACOES = { A: 'Em aberto', R: 'Aguardando entrada de saldo', E: 'Efetuada', C: 'Cancelada', X: 'Estornada' };

const SQL = {
	SITUACAO: "CASE r.SITUACAO WHEN 'A' THEN 'Em aberto' WHEN 'R' THEN 'Aguardando entrada de saldo' WHEN 'E' THEN 'Efetuada' WHEN 'C' THEN 'Cancelada' WHEN 'X' THEN 'Estornada' ELSE r.SITUACAO END",
	REQUERENTE: "COALESCE(NULLIF(TRIM(rq.NOME), ''), NULLIF(TRIM(rq.APELIDO), ''), IF(r.REQUERENTE > 0, CONCAT('Colaborador ', r.REQUERENTE), NULL))",
	RESPONSAVEL: "IF(r.RESPONSAVEL > 0, COALESCE(NULLIF(TRIM(rp.NOME), ''), NULLIF(TRIM(rp.APELIDO), ''), CONCAT('Colaborador ', r.RESPONSAVEL)), NULL)",
	BAIXA: "IF(r.ORIGEM > 0, COALESCE(NULLIF(TRIM(so.NOME), ''), CONCAT('Setor ', r.ORIGEM)), NULL)",
	REQUISITANTE: "COALESCE(NULLIF(TRIM(sd.NOME), ''), IF(r.DESTINO > 0, CONCAT('Setor ', r.DESTINO), NULL))",
	CENTRO: "IF(r.CENTRO_CUSTO > 0, COALESCE(NULLIF(TRIM(cc.NOME), ''), CONCAT('Centro de custo ', r.CENTRO_CUSTO)), NULL)",
	DATA: "DATE_FORMAT(r.DATA_MOV, '%Y-%m-%d')",
	EFETUACAO: "IF(r.DATA_EFETUACAO > '1900-01-01', DATE_FORMAT(r.DATA_EFETUACAO, '%Y-%m-%d'), NULL)",
	AGUARDANDO: "IF(r.DATA_AGUARDANDO > '1900-01-01', DATE_FORMAT(r.DATA_AGUARDANDO, '%Y-%m-%d'), NULL)",
	ITENS: () => `(SELECT COUNT(*) FROM ${PRI()}.prod_movint pm WHERE pm.CODIGO = r.CODIGO)`,
	PRODUTOS: () => `(SELECT GROUP_CONCAT(CONCAT(pm.PRODUTO, ' - ', TRIM(IFNULL(p.DESCRICAO, '')), ' (', REPLACE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM pm.QUANTIDADE)), '.', ','), ' ', TRIM(IFNULL(pm.UNIDADE, '')), ')') ORDER BY pm.ITEM SEPARATOR '; ')
		FROM ${PRI()}.prod_movint pm LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pm.PRODUTO WHERE pm.CODIGO = r.CODIGO)`,
	COM_LOTES: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.lotes_series_movint l WHERE l.CODIGO = r.CODIGO), 'S', 'N')`,
	VALOR_CUSTO: () => `(SELECT SUM(pm.QUANTIDADE * IFNULL(NULLIF(u.FATOR_QTDE, 0), 1) * pm.CUSTO) FROM ${PRI()}.prod_movint pm
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = pm.PRODUTO AND u.SIGLA = pm.UNIDADE WHERE pm.CODIGO = r.CODIGO)`,
	EMPRESA: 'sd.FILIAL',
};

/** Condição "tem um item com o produto": usada no campo Produto do filtro avançado. */
const existeProduto = (lista) => `EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmf WHERE pmf.CODIGO = r.CODIGO AND pmf.PRODUTO IN (${lista}))`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Requisição
		codigo: { rotulo: 'Nº da requisição', grupo: 'Requisição', tipo: 'numero', sql: 'r.CODIGO' },
		data_mov: { rotulo: 'Data da requisição', grupo: 'Requisição', tipo: 'data', sql: 'r.DATA_MOV' },
		data_efetuacao: { rotulo: 'Data da efetuação (ou do cancelamento/estorno)', grupo: 'Requisição', tipo: 'data', sql: 'r.DATA_EFETUACAO' },
		data_aguardando: { rotulo: 'Data em que passou a aguardar entrada de saldo', grupo: 'Requisição', tipo: 'data', sql: 'r.DATA_AGUARDANDO' },
		situacao: { rotulo: 'Situação', grupo: 'Requisição', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO' },
		destino: { rotulo: 'Setor requisitante', grupo: 'Requisição', tipo: 'lista', sql: 'r.DESTINO' },
		origem: { rotulo: 'Setor da baixa', grupo: 'Requisição', tipo: 'lista', sql: 'r.ORIGEM', semValor: '(r.ORIGEM IS NULL OR r.ORIGEM = 0)', ajuda: 'Setor de onde o estoque saiu, escolhido ao efetuar (vazio nas requisições ainda não efetuadas).' },
		empresa: { rotulo: 'Empresa do setor requisitante', grupo: 'Requisição', tipo: 'lista', sql: SQL.EMPRESA },
		requerente: { rotulo: 'Requerente', grupo: 'Requisição', tipo: 'lista', sql: 'r.REQUERENTE' },
		responsavel: { rotulo: 'Responsável (quem efetuou, cancelou ou estornou)', grupo: 'Requisição', tipo: 'lista', sql: 'r.RESPONSAVEL', semValor: '(r.RESPONSAVEL IS NULL OR r.RESPONSAVEL = 0)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Requisição', tipo: 'lista', sql: 'r.CENTRO_CUSTO', semValor: '(r.CENTRO_CUSTO IS NULL OR r.CENTRO_CUSTO = 0)' },
		historico: { rotulo: 'Histórico', grupo: 'Requisição', tipo: 'texto', sql: 'r.HISTORICO' },
		pedido: { rotulo: 'Pedido de venda', grupo: 'Requisição', tipo: 'numero', sql: 'r.PEDIDO_ID', ajuda: 'Código do pedido de onde os itens vieram (0 = sem pedido).' },
		com_pedido: { rotulo: 'Com pedido de venda', grupo: 'Requisição', tipo: 'sn', sql: "IF(r.PEDIDO_ID > 0, 'S', 'N')" },
		com_lotes: { rotulo: 'Com lotes/séries', grupo: 'Requisição', tipo: 'sn', get sql() { return SQL.COM_LOTES(); } },
		itens: { rotulo: 'Quantidade de produtos', grupo: 'Requisição', tipo: 'numero', get sql() { return SQL.ITENS(); } },

		// Produtos
		produto: {
			rotulo: 'Produto', grupo: 'Produtos', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			emLista: existeProduto, ajuda: 'Requisições que têm o produto entre os itens.',
		},
		valor_custo: { rotulo: 'Valor pelo custo', grupo: 'Produtos', tipo: 'numero', unidade: 'R$', get sql() { return SQL.VALOR_CUSTO(); }, permissao: PERMISSAO_CUSTO, ajuda: 'Soma de quantidade × custo médio gravado nos itens (o custo é o do momento da efetuação).' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): setor_req, situacao_req, historico, produtos. */
function colunas() {
	return {
		codigo: { rotulo: 'Nº', grupo: 'Requisição', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_mov: { rotulo: 'Data', grupo: 'Requisição', tipo: 'data', padrao: true, dado: 'data_mov', ordem: 'data_mov' },
		setor: { rotulo: 'Setor requisitante', grupo: 'Requisição', tipo: 'setor_req', fixa: true, padrao: true, dado: 'destino_nome', ordem: 'destino' },
		requerente: { rotulo: 'Requerente', grupo: 'Requisição', tipo: 'texto', padrao: true, dado: 'requerente_nome', ordem: 'requerente' },
		itens: { rotulo: 'Produtos', grupo: 'Requisição', tipo: 'numero', padrao: true, dado: 'itens', ordem: 'itens' },
		historico: { rotulo: 'Histórico', grupo: 'Requisição', tipo: 'historico', padrao: true, dado: 'historico' },
		situacao: { rotulo: 'Situação', grupo: 'Requisição', tipo: 'situacao_req', padrao: true, dado: 'situacao', ordem: 'situacao' },

		origem: { rotulo: 'Setor da baixa', grupo: 'Requisição', tipo: 'texto', dado: 'origem_nome', ordem: 'origem' },
		data_efetuacao: { rotulo: 'Efetuação', grupo: 'Requisição', tipo: 'data', dado: 'data_efetuacao', ordem: 'data_efetuacao' },
		data_aguardando: { rotulo: 'Aguardando desde', grupo: 'Requisição', tipo: 'data', dado: 'data_aguardando', ordem: 'data_aguardando' },
		responsavel: { rotulo: 'Responsável', grupo: 'Requisição', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel' },
		empresa: { rotulo: 'Empresa', grupo: 'Requisição', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Requisição', tipo: 'texto', dado: 'centro_custo_nome', ordem: 'centro_custo' },
		pedido: { rotulo: 'Pedido', grupo: 'Requisição', tipo: 'numero', dado: 'pedido', ordem: 'pedido' },
		com_lotes: { rotulo: 'Com lotes', grupo: 'Requisição', tipo: 'sn', get sql() { return SQL.COM_LOTES(); } },
		produtos: { rotulo: 'Itens (produto e quantidade)', grupo: 'Produtos', tipo: 'produtos', get sql() { return SQL.PRODUTOS(); } },
		valor_custo: { rotulo: 'Valor pelo custo', grupo: 'Produtos', tipo: 'moeda', get sql() { return SQL.VALOR_CUSTO(); }, permissao: PERMISSAO_CUSTO },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto há mais de 7 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'data_mov', operador: 'mais_de_dias', valor: 7 }] } },
	{ nome: 'Aguardando entrada de saldo', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R'] }] } },
	{ nome: 'Efetuadas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'data_efetuacao', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Com pedido de venda', definicao: { op: 'E', itens: [{ campo: 'com_pedido', operador: 'sim' }] } },
	{ nome: 'Sem centro de custo', definicao: { op: 'E', itens: [{ campo: 'centro_custo', operador: 'vazio' }] } },
];

/** Campos e colunas de custo só com "Visualizar relatório com o custo médio do produto" (053.08). */
async function permitido(req) {
	const custo = !!(req && await helper.verificarPermissao(PERMISSAO_CUSTO, req.userId));
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTO && custo);
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /requisicoes/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar as requisições (053.01).' });
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, empresas, pessoas, centros] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), IF(ATIVO = 'N', ' (inativo)', '')) texto FROM ${PRI()}.setores WHERE 1 = 1${condFilial} ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${condFilial} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) texto FROM ${PUB()}.cad_vend v
				WHERE v.CODIGO IN (SELECT REQUERENTE FROM ${PRI()}.movinterno WHERE TIPO_MOV = 'Q' UNION SELECT RESPONSAVEL FROM ${PRI()}.movinterno WHERE TIPO_MOV = 'Q' AND RESPONSAVEL > 0) ORDER BY 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${PRI()}.centro_custo ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = { situacao: doMapa(SITUACOES), origem: setores, destino: setores, empresa: empresas, requerente: pessoas, responsavel: pessoas, centro_custo: centros };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de requisições:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, SITUACOES, PERMISSAO_CUSTO, PERMISSAO_CONSULTAR };
