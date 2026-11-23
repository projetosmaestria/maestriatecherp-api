const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Vendas > Cadastros > Tipos de pedido (controllers/vendas/tipo_pedido.js).
 * A listagem usa o Sequelize sobre tipos_pedidos (banco público, apelido "tipos_pedidos"); orçamentos/pedidos e compras
 * ficam no banco principal (com índice em TIPO_PEDIDO). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const T = 'tipos_pedidos';
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const sn = (coluna) => `COALESCE(${T}.${coluna}, 'N')`;
const ATIVO = `IF(${T}.ATIVO = 1, 'S', 'N')`;
// O desktop grava "0000-00-00" como data vazia
const DATA = `IF(${T}.DATA_CADASTRO > '1900-01-01', DATE(${T}.DATA_CADASTRO), NULL)`;
const DIAS = `NULLIF(${T}.DIAS_PARCELA_FATURAMENTO, 0)`;

// Uso do tipo: orçamentos/pedidos (cad_orca), compras (cad_comp) e colaboradores com o tipo padrão (cad_vend)
const PEDIDOS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL()}.cad_orca o WHERE o.TIPO_PEDIDO = ${T}.CODIGO)`;
const COMPRAS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL()}.cad_comp c WHERE c.TIPO_PEDIDO = ${T}.CODIGO)`;
const COLABORADORES = `(SELECT COUNT(*) FROM cad_vend v WHERE v.TIPO_PEDIDO = ${T}.CODIGO)`;
// Integração Mercos: código do tipo na Mercos (por empresa) e empresas que integram o tipo
const CODIGO_MERCOS = `IF(EXISTS(SELECT 1 FROM tipo_pedido_mercos_ids m WHERE m.TIPO_PEDIDO_ID = ${T}.CODIGO AND TRIM(m.MERCOS_ID) <> ''), 'S', 'N')`;
const INTEGRA_MERCOS = `IF(EXISTS(SELECT 1 FROM tipo_pedido_mercos_filial f WHERE f.TIPO_PEDIDO_ID = ${T}.CODIGO AND f.INTEGRAR_MERCOS = 'S'), 'S', 'N')`;

/** Campos do filtro avançado (todos os campos do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.TIPO` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.CODIGO` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', sql: `COALESCE(${T}.CODIGO_EXTERNO, '')` },
		vendas: { rotulo: 'Aplicado em vendas', grupo: 'Onde vale', tipo: 'sn', sql: sn('VENDAS') },
		compras: { rotulo: 'Aplicado em compras', grupo: 'Onde vale', tipo: 'sn', sql: sn('COMPRAS') },
		site: { rotulo: 'Site', grupo: 'Onde vale', tipo: 'sn', sql: sn('SITE') },
		dias_parcela_faturamento: {
			rotulo: 'Dias para a parcela no faturamento', grupo: 'Regras', tipo: 'numero', sql: DIAS,
			especiais: { sem_dias: { rotulo: 'não informado', sql: `${DIAS} IS NULL` }, com_dias: { rotulo: 'informado', sql: `${DIAS} IS NOT NULL` } },
		},
		obrigatorio_anexo_pedido: { rotulo: 'Anexo obrigatório no pedido', grupo: 'Regras', tipo: 'sn', sql: sn('OBRIGATORIO_ANEXO_PEDIDO') },
		pedidos: {
			rotulo: 'Orçamentos e pedidos com o tipo', grupo: 'Uso', tipo: 'numero', sql: PEDIDOS(),
			ajuda: 'Quantidade de orçamentos, pedidos e ordens de serviço gravados com este tipo.',
		},
		compras_qtd: { rotulo: 'Compras com o tipo', grupo: 'Uso', tipo: 'numero', sql: COMPRAS() },
		colaboradores: {
			rotulo: 'Colaboradores com o tipo padrão', grupo: 'Uso', tipo: 'numero', sql: COLABORADORES,
			ajuda: 'Colaboradores que têm este tipo como padrão nos pedidos que lançam.',
		},
		codigo_mercos: {
			rotulo: 'Tem código na Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: CODIGO_MERCOS,
			ajuda: 'O tipo tem o código correspondente na Mercos em ao menos uma empresa.',
		},
		integra_mercos: {
			rotulo: 'Integra com a Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: INTEGRA_MERCOS,
			ajuda: 'Ao menos uma empresa está marcada para integrar este tipo com a Mercos.',
		},
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: DATA },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, tipo_pedido (descrição com as regras
 * abaixo), usos (vendas/compras), ativo (1/0), dias ("—" quando vazio) e contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Tipo de pedido', grupo: 'Identificação', tipo: 'tipo_pedido', fixa: true, padrao: true, dado: 'tipo', ordem: 'descricao' },
		usos: { rotulo: 'Aplicado em', grupo: 'Onde vale', tipo: 'usos', padrao: true, dado: 'usos', ordem: false },
		dias_parcela_faturamento: { rotulo: 'Dias p/ parcela', grupo: 'Regras', tipo: 'dias', padrao: true, dado: 'dias_parcela_faturamento', ordem: 'dias_parcela_faturamento' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
		vendas: { rotulo: 'Vendas', grupo: 'Onde vale', tipo: 'sn', dado: 'vendas', ordem: 'vendas' },
		compras: { rotulo: 'Compras', grupo: 'Onde vale', tipo: 'sn', dado: 'compras', ordem: 'compras' },
		site: { rotulo: 'Site', grupo: 'Onde vale', tipo: 'sn', dado: 'site', ordem: 'site' },
		obrigatorio_anexo_pedido: { rotulo: 'Anexo obrigatório', grupo: 'Regras', tipo: 'sn', dado: 'obrigatorio_anexo_pedido', ordem: 'obrigatorio_anexo_pedido' },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', dado: 'codigo_externo', ordem: 'codigo_externo' },
		pedidos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: PEDIDOS() },
		compras_qtd: { rotulo: 'Compras (qtd.)', grupo: 'Uso', tipo: 'contagem', sql: COMPRAS() },
		colaboradores: { rotulo: 'Colaboradores (padrão)', grupo: 'Uso', tipo: 'contagem', sql: COLABORADORES },
		codigo_mercos: { rotulo: 'Código na Mercos', grupo: 'Integração Mercos', tipo: 'sn', sql: CODIGO_MERCOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usados em vendas', definicao: { op: 'E', itens: [{ campo: 'vendas', operador: 'sim' }] } },
	{ nome: 'Usados em compras', definicao: { op: 'E', itens: [{ campo: 'compras', operador: 'sim' }] } },
	{ nome: 'Com anexo obrigatório no pedido', definicao: { op: 'E', itens: [{ campo: 'obrigatorio_anexo_pedido', operador: 'sim' }] } },
	{ nome: 'Sem uso em orçamentos, pedidos e compras', definicao: { op: 'E', itens: [{ campo: 'pedidos', operador: 'igual', valor: 0 }, { campo: 'compras_qtd', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /tipo_pedido/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de tipos de pedido:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS };
