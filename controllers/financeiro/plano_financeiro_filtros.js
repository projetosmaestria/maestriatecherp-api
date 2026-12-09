const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Plano financeiro
 * (controllers/financeiro/plano_financeiro.js). A listagem usa o Sequelize sobre principal.plano_financeiro
 * (apelido "plano_financeiro"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * O plano é guardado nos lançamentos pelo CODIGO, na coluna CENTRO_CUSTO de ct_pagar, ct_receb e mv_conta
 * (no desktop DEPART é o centro de custo). Os números de movimento seguem as empresas liberadas para o usuário:
 * campos() e colunas() recebem { x, c } com a condição de filiais_usuario sobre os apelidos "x" (títulos)
 * e "c" (conta movimento dos lançamentos de conta).
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const sn = (coluna) => `IF(${coluna} = 'N', 'N', 'S')`;
const NAO_PAGO = "(x.DATA_PGTO IS NULL OR x.DATA_PGTO <= '1900-01-01')";
const SEM = { x: '', c: '' };

// Nível na árvore pelo código (01 = 1, 01.01 = 2...): o desktop grava o nível - 1 em SUPERIOR
const NIVEL = "(LENGTH(plano_financeiro.COD_CONTABIL) - LENGTH(REPLACE(plano_financeiro.COD_CONTABIL, '.', '')) + 1)";
const COD_SUPERIOR = `IF(${NIVEL} > 1, SUBSTRING_INDEX(plano_financeiro.COD_CONTABIL, '.', ${NIVEL} - 1), NULL)`;

const MOV = {
	pagar: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO${f.x})`,
	receber: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO${f.x})`,
	conta: (f) => `(SELECT COUNT(*) FROM ${FIN()}.mv_conta m JOIN ${FIN()}.ct_mvto c ON c.CODIGO = m.CONTA WHERE m.CENTRO_CUSTO = plano_financeiro.CODIGO${f.c})`,
	pagarAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO AND ${NAO_PAGO}${f.x})`,
	receberAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO AND ${NAO_PAGO}${f.x})`,
	ultimo: (f) => `NULLIF(GREATEST(
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_pagar x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO AND x.DATA_LANCAMENTO > '1900-01-01'${f.x}), '1900-01-01'),
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_receb x WHERE x.CENTRO_CUSTO = plano_financeiro.CODIGO AND x.DATA_LANCAMENTO > '1900-01-01'${f.x}), '1900-01-01'),
		COALESCE((SELECT MAX(m.DATA_MVTO) FROM ${FIN()}.mv_conta m JOIN ${FIN()}.ct_mvto c ON c.CODIGO = m.CONTA WHERE m.CENTRO_CUSTO = plano_financeiro.CODIGO AND m.DATA_MVTO > '1900-01-01'${f.c}), '1900-01-01')), '1900-01-01')`,
	// Planos logo abaixo (pelo código: 01.01.001 fica abaixo de 01.01)
	subplanos: () => `(SELECT COUNT(*) FROM ${PRI()}.plano_financeiro s WHERE s.COD_CONTABIL LIKE CONCAT(plano_financeiro.COD_CONTABIL, '.%')
		AND (LENGTH(s.COD_CONTABIL) - LENGTH(REPLACE(s.COD_CONTABIL, '.', ''))) = (LENGTH(plano_financeiro.COD_CONTABIL) - LENGTH(REPLACE(plano_financeiro.COD_CONTABIL, '.', ''))) + 1)`,
	superior: () => `(SELECT CONCAT(s.COD_CONTABIL, ' - ', TRIM(s.NOME)) FROM ${PRI()}.plano_financeiro s WHERE s.COD_CONTABIL = ${COD_SUPERIOR} LIMIT 1)`,
	dre: () => `(SELECT COUNT(DISTINCT b.DRE_MODELO_ID) FROM ${FIN()}.dre_modelo_bloco_conta d JOIN ${FIN()}.dre_modelo_bloco b ON b.CODIGO = d.BLOCO_ID WHERE d.PLANO_ID = plano_financeiro.CODIGO)`,
};
const lancamentos = (f) => `(${MOV.pagar(f)} + ${MOV.receber(f)} + ${MOV.conta(f)})`;

// Conta do plano referencial da Receita Federal escolhida no plano (RECEITA_ID; 0 e nulo = sem conta)
const RECEITA = {
	codigo: () => `(SELECT TRIM(r.CODIGO) FROM ${PRI()}.plano_contabil_receita r WHERE r.ID = plano_financeiro.RECEITA_ID AND plano_financeiro.RECEITA_ID > 0)`,
	texto: () => `(SELECT CONCAT(TRIM(r.CODIGO), ' - ', TRIM(r.DESCRICAO)) FROM ${PRI()}.plano_contabil_receita r WHERE r.ID = plano_financeiro.RECEITA_ID AND plano_financeiro.RECEITA_ID > 0)`,
};

const LISTAS = {
	tipo: [{ valor: 'T', texto: 'Titular' }, { valor: 'O', texto: 'Operacional' }],
	tipo_conta: [{ valor: 'A', texto: 'Ativo' }, { valor: 'P', texto: 'Passivo' }, { valor: 'R', texto: 'Resultado' }],
	receita_despesa: [{ valor: 'R', texto: 'Receita' }, { valor: 'D', texto: 'Despesa' }],
	plano_contas: [{ valor: 'P', texto: 'Padrão' }, { valor: 'A', texto: 'Alternativo' }],
};

/** Campos do filtro avançado. f: condições das empresas liberadas ({ x, c }). */
function campos(f = SEM) {
	return {
		// Identificação
		cod_contabil: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', sql: 'plano_financeiro.COD_CONTABIL' },
		nome: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'plano_financeiro.NOME' },
		codigo: { rotulo: 'ID (código interno)', grupo: 'Identificação', tipo: 'numero', sql: 'plano_financeiro.CODIGO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: sn('plano_financeiro.ATIVO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: "NULLIF(plano_financeiro.DATA_CADASTRO, '0000-00-00')" },

		// Posição no plano
		nivel: { rotulo: 'Nível', grupo: 'Posição no plano', tipo: 'numero', sql: NIVEL, ajuda: '1 = primeiro nível (ex.: 01), 2 = 01.01, 3 = 01.01.001...' },
		superior: { rotulo: 'Código do plano superior', grupo: 'Posição no plano', tipo: 'texto', sql: COD_SUPERIOR },
		subplanos: { rotulo: 'Planos logo abaixo (quantidade)', grupo: 'Posição no plano', tipo: 'numero', sql: MOV.subplanos() },

		// Natureza
		tipo: { rotulo: 'Tipo (titular/operacional)', grupo: 'Natureza', tipo: 'lista', valorTexto: true, sql: 'plano_financeiro.TIPO' },
		tipo_conta: { rotulo: 'Tipo de conta', grupo: 'Natureza', tipo: 'lista', valorTexto: true, sql: 'plano_financeiro.TIPO_CONTA' },
		receita_despesa: {
			rotulo: 'Receita/despesa', grupo: 'Natureza', tipo: 'lista', valorTexto: true, sql: "COALESCE(plano_financeiro.RECEITA_DESPESA, '')",
			semValor: "(COALESCE(plano_financeiro.RECEITA_DESPESA, '') = '')",
		},
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Natureza', tipo: 'lista', valorTexto: true, sql: 'plano_financeiro.PLANO_CONTAS' },
		total_result: { rotulo: 'Totaliza no relatório de previsão', grupo: 'Natureza', tipo: 'sn', sql: sn('plano_financeiro.TOTAL_RESULT') },
		cod_relacional: {
			rotulo: 'Código relacional', grupo: 'Natureza', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(plano_financeiro.COD_RELACIONAL), '0'), '')",
		},
		projuris_id: { projuris: true,
			rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(plano_financeiro.PROJURIS_ID), '0'), '')",
			ajuda: 'Plano de contas do ProJuris ligado a este plano. Vazio: sem vínculo.',
		},
		conta_contabil: { rotulo: 'Com conta contábil vinculada', grupo: 'Natureza', tipo: 'sn', sql: "IF(COALESCE(plano_financeiro.ID_CODIGO_CONTABIL, 0) > 0, 'S', 'N')" },
		conta_receita: {
			rotulo: 'Conta da Receita Federal (código)', grupo: 'Natureza', tipo: 'texto', sql: RECEITA.codigo(),
			ajuda: 'Código da conta no plano referencial da Receita Federal (ex.: 3.01.01.07.01.18). Vazio: sem conta da Receita.',
		},
		com_conta_receita: { rotulo: 'Com conta da Receita Federal', grupo: 'Natureza', tipo: 'sn', sql: "IF(COALESCE(plano_financeiro.RECEITA_ID, 0) > 0, 'S', 'N')" },
		dre: { rotulo: 'Modelos de DRE que usam o plano', grupo: 'Natureza', tipo: 'numero', sql: MOV.dre() },

		// Movimento (só das empresas liberadas para o usuário)
		lancamentos: {
			rotulo: 'Lançamentos (pagar, receber e contas)', grupo: 'Movimento', tipo: 'numero', sql: lancamentos(f),
			ajuda: 'Contas a pagar, a receber e lançamentos de conta com este plano, nas empresas liberadas para você.',
		},
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: MOV.pagar(f) },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: MOV.receber(f) },
		qtd_conta: { rotulo: 'Lançamentos de conta', grupo: 'Movimento', tipo: 'numero', sql: MOV.conta(f) },
		pagar_aberto: { rotulo: 'Valor a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pagarAberto(f) },
		receber_aberto: { rotulo: 'Valor a receber em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.receberAberto(f) },
		ultimo_lancamento: { rotulo: 'Último lançamento', grupo: 'Movimento', tipo: 'data', sql: MOV.ultimo(f) },
	};
}

/*
 * Colunas da grid (a listagem é em árvore: a ordem é sempre a da hierarquia, sem ordenação por coluna).
 * Tipos próprios da tela (desenhados no front): codigo_plano, plano, natureza e situacao.
 */
function colunas(f = SEM) {
	return {
		cod_contabil: { rotulo: 'Código', grupo: 'Identificação', tipo: 'codigo_plano', padrao: true, dado: 'cod_contabil', ordem: false },
		plano: { rotulo: 'Plano', grupo: 'Identificação', tipo: 'plano', fixa: true, padrao: true, dado: 'nome', ordem: false },
		natureza: { rotulo: 'Tipo de conta', grupo: 'Natureza', tipo: 'natureza', padrao: true, dado: 'tipo_conta', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: false },

		codigo: { rotulo: 'ID', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: false },
		nivel: { rotulo: 'Nível', grupo: 'Posição no plano', tipo: 'numero', sql: NIVEL, ordem: false },
		superior: { rotulo: 'Plano superior', grupo: 'Posição no plano', tipo: 'texto', sql: MOV.superior(), ordem: false },
		subplanos: { rotulo: 'Planos logo abaixo', grupo: 'Posição no plano', tipo: 'numero', sql: `NULLIF(${MOV.subplanos()}, 0)`, ordem: false },
		tipo: { rotulo: 'Tipo', grupo: 'Natureza', tipo: 'tipo_plano', dado: 'tipo', ordem: false },
		receita_despesa: { rotulo: 'Receita/despesa', grupo: 'Natureza', tipo: 'receita_despesa', dado: 'receita_despesa', ordem: false },
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Natureza', tipo: 'plano_contas', dado: 'plano_contas', ordem: false },
		total_result: { rotulo: 'Totaliza na previsão', grupo: 'Natureza', tipo: 'sn', dado: 'total_result', ordem: false },
		cod_relacional: { rotulo: 'Código relacional', grupo: 'Natureza', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(plano_financeiro.COD_RELACIONAL), '0'), '')", ordem: false },
		dre: { rotulo: 'Modelos de DRE', grupo: 'Natureza', tipo: 'numero', sql: `NULLIF(${MOV.dre()}, 0)`, ordem: false },
		conta_receita: { rotulo: 'Conta da Receita Federal', grupo: 'Natureza', tipo: 'texto', sql: RECEITA.texto(), ordem: false },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(plano_financeiro.PROJURIS_ID), '0'), '')", ordem: false },

		lancamentos: { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${lancamentos(f)}, 0)`, ordem: false },
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.pagar(f)}, 0)`, ordem: false },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.receber(f)}, 0)`, ordem: false },
		qtd_conta: { rotulo: 'Lançamentos de conta', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.conta(f)}, 0)`, ordem: false },
		pagar_aberto: { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pagarAberto(f)}, 0)`, ordem: false },
		receber_aberto: { rotulo: 'A receber em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.receberAberto(f)}, 0)`, ordem: false },
		ultimo_lancamento: { rotulo: 'Último lançamento', grupo: 'Movimento', tipo: 'data', sql: MOV.ultimo(f), ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Operacionais sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['O'] }, { campo: 'lancamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Titulares sem planos abaixo', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['T'] }, { campo: 'subplanos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Operacionais com planos abaixo', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['O'] }, { campo: 'subplanos', operador: 'maior', valor: 0 }] } },
	{
		nome: 'Ativo/Passivo com receita ou despesa',
		definicao: { op: 'E', itens: [{ campo: 'tipo_conta', operador: 'em', valor: ['A', 'P'] }, { campo: 'receita_despesa', operador: 'preenchido' }] },
	},
	{ nome: 'Resultado sem receita/despesa', definicao: { op: 'E', itens: [{ campo: 'tipo_conta', operador: 'em', valor: ['R'] }, { campo: 'tipo', operador: 'em', valor: ['O'] }, { campo: 'receita_despesa', operador: 'vazio' }] } },
	{ nome: 'Operacionais sem conta da Receita Federal', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['O'] }, { campo: 'com_conta_receita', operador: 'nao' }] } },
	{ nome: 'Com contas em aberto', definicao: { op: 'OU', itens: [{ campo: 'pagar_aberto', operador: 'maior', valor: 0 }, { campo: 'receber_aberto', operador: 'maior', valor: 0 }] } },
	{
		nome: 'Ativos sem lançamento há mais de 1 ano',
		definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'tipo', operador: 'em', valor: ['O'] }, { op: 'OU', itens: [{ campo: 'ultimo_lancamento', operador: 'vazio' }, { campo: 'ultimo_lancamento', operador: 'mais_de_dias', valor: 365 }] }] },
	},
];

/** Todos os campos valem para quem consulta a tela, menos o código no ProJuris sem a integração ligada (utils/projuris_campo.js). */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

/** GET /plano_financeiro/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (LISTAS[c.campo] ? { ...c, opcoes: LISTAS[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do plano financeiro:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NIVEL };
