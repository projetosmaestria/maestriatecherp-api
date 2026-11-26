const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const movinterno = require('../../services/estoque/movinterno');

/*
 * Filtro avançado e colunas da grid de Compras e Estoque > Transferências entre setores
 * (controllers/compra/transferencia_setores.js). A listagem é SQL direto sobre principal.movinterno ("r", TIPO_MOV 'T'),
 * com o requerente e o responsável (publico.cad_vend, "rq" e "rp"), os setores de origem e de destino
 * (principal.setores, "so" e "sd") e o centro de custo (principal.centro_custo, "cc"). Os produtos ficam em
 * principal.prod_movint (quantidade na unidade escolhida no item). Mantenha CAMPOS e COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > Movimentação interna > 053
const PERMISSAO_CONSULTAR = '053.01';
const PERMISSAO_CUSTO = '053.08';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

// Rótulos da web (o desktop mostrava "Aberto", "Encerrado" e "Cancelado"; X = cancelada depois de efetuada)
const SITUACOES = { A: 'Em aberto', E: 'Efetuada', C: 'Cancelada', X: 'Estornada' };

const SQL = {
	SITUACAO: "CASE r.SITUACAO WHEN 'A' THEN 'Em aberto' WHEN 'E' THEN 'Efetuada' WHEN 'C' THEN 'Cancelada' WHEN 'X' THEN 'Estornada' ELSE r.SITUACAO END",
	REQUERENTE: "COALESCE(NULLIF(TRIM(rq.NOME), ''), NULLIF(TRIM(rq.APELIDO), ''), IF(r.REQUERENTE > 0, CONCAT('Colaborador ', r.REQUERENTE), NULL))",
	RESPONSAVEL: "IF(r.RESPONSAVEL > 0, COALESCE(NULLIF(TRIM(rp.NOME), ''), NULLIF(TRIM(rp.APELIDO), ''), CONCAT('Colaborador ', r.RESPONSAVEL)), NULL)",
	ORIGEM: "COALESCE(NULLIF(TRIM(so.NOME), ''), IF(r.ORIGEM > 0, CONCAT('Setor ', r.ORIGEM), NULL))",
	DESTINO: "COALESCE(NULLIF(TRIM(sd.NOME), ''), IF(r.DESTINO > 0, CONCAT('Setor ', r.DESTINO), NULL))",
	CENTRO: "IF(r.CENTRO_CUSTO > 0, COALESCE(NULLIF(TRIM(cc.NOME), ''), CONCAT('Centro de custo ', r.CENTRO_CUSTO)), NULL)",
	DATA: "DATE_FORMAT(r.DATA_MOV, '%Y-%m-%d')",
	EFETUACAO: "IF(r.DATA_EFETUACAO > '1900-01-01', DATE_FORMAT(r.DATA_EFETUACAO, '%Y-%m-%d'), NULL)",
	ITENS: () => `(SELECT COUNT(*) FROM ${PRI()}.prod_movint pm WHERE pm.CODIGO = r.CODIGO)`,
	PRODUTOS: () => `(SELECT GROUP_CONCAT(CONCAT(pm.PRODUTO, ' - ', TRIM(IFNULL(p.DESCRICAO, '')), ' (', REPLACE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM pm.QUANTIDADE)), '.', ','), ' ', TRIM(IFNULL(pm.UNIDADE, '')), ')') ORDER BY pm.ITEM SEPARATOR '; ')
		FROM ${PRI()}.prod_movint pm LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pm.PRODUTO WHERE pm.CODIGO = r.CODIGO)`,
	COM_LOTES: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.lotes_series_movint l WHERE l.CODIGO = r.CODIGO), 'S', 'N')`,
	VALOR_CUSTO: () => `(SELECT SUM(pm.QUANTIDADE * IFNULL(NULLIF(u.FATOR_QTDE, 0), 1) * pm.CUSTO) FROM ${PRI()}.prod_movint pm
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = pm.PRODUTO AND u.SIGLA = pm.UNIDADE WHERE pm.CODIGO = r.CODIGO)`,
	EMPRESA: 'so.FILIAL',
	// Colunas opcionais da movinterno (scripts_banco/script_movinterno_datas_recebedor.sql): data e hora em dd/mm/aaaa hh:mm
	// (31/12/1899 = transferência antiga marcada como impressa: sem data)
	DATAHORA: (coluna) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%d/%m/%Y %H:%i'), NULL)`,
	RECEBEDOR: () => `IF(r.RECEBEDOR_ID > 0, (SELECT COALESCE(NULLIF(TRIM(rr.NOME), ''), NULLIF(TRIM(rr.APELIDO), ''), CONCAT('Colaborador ', rr.CODIGO))
		FROM ${PUB()}.cad_vend rr WHERE rr.CODIGO = r.RECEBEDOR_ID), NULL)`,
};

/**
 * Campos e colunas com "opcional": dependem de uma coluna que só existe nas empresas que aplicaram o script
 * script_movinterno_datas_recebedor.sql. disponiveis() tira os que a empresa atual não tem (opc = conjunto das colunas).
 */
function disponiveis(mapa, opc) {
	return Object.fromEntries(Object.entries(mapa).filter(([, c]) => !c.opcional || (opc && opc.has(c.opcional))));
}

/** Condição "tem um item com o produto": usada no campo Produto do filtro avançado. */
const existeProduto = (lista) => `EXISTS (SELECT 1 FROM ${PRI()}.prod_movint pmf WHERE pmf.CODIGO = r.CODIGO AND pmf.PRODUTO IN (${lista}))`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Transferência
		codigo: { rotulo: 'Nº da transferência', grupo: 'Transferência', tipo: 'numero', sql: 'r.CODIGO' },
		data_mov: { rotulo: 'Data da transferência', grupo: 'Transferência', tipo: 'data', sql: 'r.DATA_MOV' },
		data_efetuacao: { rotulo: 'Data da efetuação (ou do cancelamento)', grupo: 'Transferência', tipo: 'data', sql: 'r.DATA_EFETUACAO' },
		situacao: { rotulo: 'Situação', grupo: 'Transferência', tipo: 'lista', valorTexto: true, sql: 'r.SITUACAO' },
		origem: { rotulo: 'Setor de origem', grupo: 'Transferência', tipo: 'lista', sql: 'r.ORIGEM' },
		destino: { rotulo: 'Setor de destino', grupo: 'Transferência', tipo: 'lista', sql: 'r.DESTINO' },
		empresa: { rotulo: 'Empresa do setor de origem', grupo: 'Transferência', tipo: 'lista', sql: SQL.EMPRESA },
		requerente: { rotulo: 'Requerente', grupo: 'Transferência', tipo: 'lista', sql: 'r.REQUERENTE' },
		responsavel: { rotulo: 'Responsável (quem efetuou ou cancelou)', grupo: 'Transferência', tipo: 'lista', sql: 'r.RESPONSAVEL', semValor: '(r.RESPONSAVEL IS NULL OR r.RESPONSAVEL = 0)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Transferência', tipo: 'lista', sql: 'r.CENTRO_CUSTO', semValor: '(r.CENTRO_CUSTO IS NULL OR r.CENTRO_CUSTO = 0)' },
		historico: { rotulo: 'Histórico', grupo: 'Transferência', tipo: 'texto', sql: 'r.HISTORICO' },
		producao: { rotulo: 'Ordem de produção (OP)', grupo: 'Transferência', tipo: 'numero', sql: 'r.PRODUCAO_ID', ajuda: 'Código da ordem de produção ligada à transferência (0 = sem OP).' },
		com_op: { rotulo: 'Com ordem de produção', grupo: 'Transferência', tipo: 'sn', sql: "IF(r.PRODUCAO_ID > 0, 'S', 'N')" },
		pedido: { rotulo: 'Pedido de venda', grupo: 'Transferência', tipo: 'numero', sql: 'r.PEDIDO_ID', ajuda: 'Código do pedido ligado à transferência (0 = sem pedido).' },
		com_pedido: { rotulo: 'Com pedido de venda', grupo: 'Transferência', tipo: 'sn', sql: "IF(r.PEDIDO_ID > 0, 'S', 'N')" },
		com_lotes: { rotulo: 'Com lotes/séries escolhidos', grupo: 'Transferência', tipo: 'sn', get sql() { return SQL.COM_LOTES(); } },
		itens: { rotulo: 'Quantidade de produtos', grupo: 'Transferência', tipo: 'numero', get sql() { return SQL.ITENS(); } },

		// Requisição impressa e recebimento (bip do código de barras) — colunas opcionais
		data_requisicao: { rotulo: 'Data da gravação da requisição', grupo: 'Requisição e recebimento', tipo: 'data', sql: 'DATE(r.DATA_REQUISICAO)', opcional: 'DATA_REQUISICAO' },
		impressa: { rotulo: 'Requisição impressa', grupo: 'Requisição e recebimento', tipo: 'sn', sql: "IF(r.DATA_IMPRESSAO IS NOT NULL, 'S', 'N')", opcional: 'DATA_IMPRESSAO', ajuda: 'Inclui as antigas, marcadas como impressas na implantação.' },
		data_impressao: { rotulo: 'Data da impressão', grupo: 'Requisição e recebimento', tipo: 'data', sql: "DATE(IF(r.DATA_IMPRESSAO > '1900-01-01', r.DATA_IMPRESSAO, NULL))", opcional: 'DATA_IMPRESSAO' },
		data_transferencia: { rotulo: 'Data da transferência (efetivação)', grupo: 'Requisição e recebimento', tipo: 'data', sql: 'DATE(r.DATA_TRANSFERENCIA)', opcional: 'DATA_TRANSFERENCIA' },
		recebedor: { rotulo: 'Recebido por (bip)', grupo: 'Requisição e recebimento', tipo: 'lista', sql: 'r.RECEBEDOR_ID', semValor: '(r.RECEBEDOR_ID IS NULL OR r.RECEBEDOR_ID = 0)', opcional: 'RECEBEDOR_ID' },

		// Produtos
		produto: {
			rotulo: 'Produto', grupo: 'Produtos', tipo: 'lista', sql: 'r.CODIGO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			emLista: existeProduto, ajuda: 'Transferências que têm o produto entre os itens.',
		},
		valor_custo: { rotulo: 'Valor pelo custo', grupo: 'Produtos', tipo: 'numero', unidade: 'R$', get sql() { return SQL.VALOR_CUSTO(); }, permissao: PERMISSAO_CUSTO, ajuda: 'Soma de quantidade × custo médio gravado nos itens (o custo é o do momento da efetuação).' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): situacao_transf, setores, historico, produtos. */
function colunas() {
	return {
		codigo: { rotulo: 'Nº', grupo: 'Transferência', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_mov: { rotulo: 'Data', grupo: 'Transferência', tipo: 'data', padrao: true, dado: 'data_mov', ordem: 'data_mov' },
		setores: { rotulo: 'Origem → destino', grupo: 'Transferência', tipo: 'setores', fixa: true, padrao: true, dado: 'origem_nome', ordem: 'origem' },
		requerente: { rotulo: 'Requerente', grupo: 'Transferência', tipo: 'texto', padrao: true, dado: 'requerente_nome', ordem: 'requerente' },
		itens: { rotulo: 'Produtos', grupo: 'Transferência', tipo: 'numero', padrao: true, dado: 'itens', ordem: 'itens' },
		historico: { rotulo: 'Histórico', grupo: 'Transferência', tipo: 'historico', padrao: true, dado: 'historico' },
		situacao: { rotulo: 'Situação', grupo: 'Transferência', tipo: 'situacao_transf', padrao: true, dado: 'situacao', ordem: 'situacao' },

		data_efetuacao: { rotulo: 'Efetuação', grupo: 'Transferência', tipo: 'data', dado: 'data_efetuacao', ordem: 'data_efetuacao' },
		responsavel: { rotulo: 'Responsável', grupo: 'Transferência', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel' },
		origem: { rotulo: 'Setor de origem', grupo: 'Transferência', tipo: 'texto', dado: 'origem_nome', ordem: 'origem' },
		destino: { rotulo: 'Setor de destino', grupo: 'Transferência', tipo: 'texto', dado: 'destino_nome', ordem: 'destino' },
		empresa: { rotulo: 'Empresa', grupo: 'Transferência', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Transferência', tipo: 'texto', dado: 'centro_custo_nome', ordem: 'centro_custo' },
		producao: { rotulo: 'OP', grupo: 'Transferência', tipo: 'numero', dado: 'producao', ordem: 'producao' },
		pedido: { rotulo: 'Pedido', grupo: 'Transferência', tipo: 'numero', dado: 'pedido', ordem: 'pedido' },
		data_requisicao: { rotulo: 'Requisição em', grupo: 'Requisição e recebimento', tipo: 'texto', dado: 'data_requisicao', ordem: 'data_requisicao', opcional: 'DATA_REQUISICAO' },
		data_impressao: { rotulo: 'Impressa em', grupo: 'Requisição e recebimento', tipo: 'texto', dado: 'data_impressao', ordem: 'data_impressao', opcional: 'DATA_IMPRESSAO' },
		data_transferencia: { rotulo: 'Transferida em', grupo: 'Requisição e recebimento', tipo: 'texto', dado: 'data_transferencia', ordem: 'data_transferencia', opcional: 'DATA_TRANSFERENCIA' },
		recebedor: { rotulo: 'Recebido por', grupo: 'Requisição e recebimento', tipo: 'texto', dado: 'recebedor_nome', ordem: 'recebedor', opcional: 'RECEBEDOR_ID' },
		com_lotes: { rotulo: 'Com lotes', grupo: 'Transferência', tipo: 'sn', get sql() { return SQL.COM_LOTES(); } },
		produtos: { rotulo: 'Itens (produto e quantidade)', grupo: 'Produtos', tipo: 'produtos', get sql() { return SQL.PRODUTOS(); } },
		valor_custo: { rotulo: 'Valor pelo custo', grupo: 'Produtos', tipo: 'moeda', get sql() { return SQL.VALOR_CUSTO(); }, permissao: PERMISSAO_CUSTO },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto há mais de 7 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'data_mov', operador: 'mais_de_dias', valor: 7 }] } },
	{ nome: 'Efetuadas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'data_efetuacao', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Com ordem de produção', definicao: { op: 'E', itens: [{ campo: 'com_op', operador: 'sim' }] } },
	{ nome: 'Com lotes/séries', definicao: { op: 'E', itens: [{ campo: 'com_lotes', operador: 'sim' }] } },
];

/** Campos e colunas de custo só com "Visualizar relatório com o custo médio do produto" (053.08). */
async function permitido(req) {
	const custo = !!(req && await helper.verificarPermissao(PERMISSAO_CUSTO, req.userId));
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTO && custo);
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /transferencia_setores/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar as transferências entre setores (053.01).' });
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const opc = await movinterno.colunasOpcionais(principal);
		const [setores, empresas, pessoas, centros, recebedores] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), IF(ATIVO = 'N', ' (inativo)', '')) texto FROM ${PRI()}.setores WHERE 1 = 1${condFilial} ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${condFilial} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) texto FROM ${PUB()}.cad_vend v
				WHERE v.CODIGO IN (SELECT REQUERENTE FROM ${PRI()}.movinterno WHERE TIPO_MOV = 'T' UNION SELECT RESPONSAVEL FROM ${PRI()}.movinterno WHERE TIPO_MOV = 'T' AND RESPONSAVEL > 0) ORDER BY 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${PRI()}.centro_custo ORDER BY NOME`).catch(() => []),
			opc.has('RECEBEDOR_ID')
				? consultar(`SELECT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) texto FROM ${PUB()}.cad_vend v
					WHERE v.CODIGO IN (SELECT RECEBEDOR_ID FROM ${PRI()}.movinterno WHERE TIPO_MOV = 'T' AND RECEBEDOR_ID > 0) ORDER BY 2`).catch(() => [])
				: [],
		]);
		const opcoes = { situacao: doMapa(SITUACOES), origem: setores, destino: setores, empresa: empresas, requerente: pessoas, responsavel: pessoas, centro_custo: centros, recebedor: recebedores };
		const lista = catalogoPublico(disponiveis(campos(), opc), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de transferências entre setores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, disponiveis, permitido, catalogo, SQL, SITUACOES, PERMISSAO_CUSTO, PERMISSAO_CONSULTAR };
