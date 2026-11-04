const { QueryTypes } = require('sequelize');
const db_publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Formas de pagamento
 * (controllers/financeiro/forma_pagamento.js). A listagem usa o Sequelize sobre cad_fpgt (apelido "cad_fpgt").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_publico.query(sql, { type: QueryTypes.SELECT, replacements });

const sn = (coluna) => `IF(${coluna} = 'S', 'S', 'N')`;
const TAXAS = () => `${P()}_publico.tiporec_fpgto`;
const CLIENTES = () => `${P()}_publico.cliente_formas_pagamento`;
// À vista: sem parcelas ou uma parcela no dia (mesma regra do filtro "parcelamento" da listagem)
const A_VISTA = '(cad_fpgt.NUM_PARCELAS <= 0 OR (cad_fpgt.NUM_PARCELAS = 1 AND cad_fpgt.DIAS_ENTRADA = 0))';

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_fpgt.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'cad_fpgt.DESCRICAO' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: sn('cad_fpgt.ATIVO') },
		site: { rotulo: 'Disponível no site', grupo: 'Identificação', tipo: 'sn', sql: sn('cad_fpgt.SITE') },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', sql: 'cad_fpgt.CODIGO_EXTERNO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'cad_fpgt.DATA_CADASTRO' },

		// Parcelamento
		a_vista: { rotulo: 'À vista', grupo: 'Parcelamento', tipo: 'sn', sql: `IF(${A_VISTA}, 'S', 'N')` },
		num_parcelas: { rotulo: 'Número de parcelas', grupo: 'Parcelamento', tipo: 'numero', sql: 'cad_fpgt.NUM_PARCELAS' },
		dias_entrada: { rotulo: 'Dias até a 1ª parcela', grupo: 'Parcelamento', tipo: 'numero', sql: 'cad_fpgt.DIAS_ENTRADA' },
		intervalo: { rotulo: 'Intervalo entre parcelas (dias)', grupo: 'Parcelamento', tipo: 'numero', sql: 'cad_fpgt.INTERVALO' },
		prazo_medio: { rotulo: 'Prazo médio (dias)', grupo: 'Parcelamento', tipo: 'numero', sql: 'cad_fpgt.PRAZO_MEDIO' },

		// Acréscimo e desconto
		acrescimo: { rotulo: 'Acréscimo (%)', grupo: 'Acréscimo e desconto', tipo: 'numero', sql: 'cad_fpgt.ACRESCIMO' },
		desconto: { rotulo: 'Desconto (%)', grupo: 'Acréscimo e desconto', tipo: 'numero', sql: 'cad_fpgt.DESCONTO' },
		desc_maximo: { rotulo: 'Desconto adicional máximo (%)', grupo: 'Acréscimo e desconto', tipo: 'numero', sql: 'cad_fpgt.DESC_MAXIMO' },

		// Vínculos
		get tipo_rec() {
			return {
				rotulo: 'Tipo de pagamento/recebimento com taxa', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_fpgt.CODIGO',
				emLista: (valores) => `EXISTS (SELECT 1 FROM ${TAXAS()} t WHERE t.FORMA_PGTO = cad_fpgt.CODIGO AND t.TIPO_REC IN (${valores}))`,
				semValor: `NOT EXISTS (SELECT 1 FROM ${TAXAS()} t WHERE t.FORMA_PGTO = cad_fpgt.CODIGO)`,
			};
		},
		get taxa() {
			return { rotulo: 'Maior taxa por tipo de recebimento (%)', grupo: 'Vínculos', tipo: 'numero', sql: `(SELECT COALESCE(MAX(t.TAXA), 0) FROM ${TAXAS()} t WHERE t.FORMA_PGTO = cad_fpgt.CODIGO)` };
		},
		get restrita_clientes() {
			return {
				rotulo: 'Liberada para clientes específicos', grupo: 'Vínculos', tipo: 'sn',
				sql: `IF(EXISTS (SELECT 1 FROM ${CLIENTES()} c WHERE c.FORMA_PAGAMENTO_ID = cad_fpgt.CODIGO), 'S', 'N')`,
				ajuda: 'Formas vinculadas a pelo menos um cliente no cadastro de clientes.',
			};
		},
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): forma,
 * prazo, ajustes, site e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		forma: { rotulo: 'Forma de pagamento', grupo: 'Identificação', tipo: 'forma', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		prazo_medio: { rotulo: 'Prazo médio', grupo: 'Parcelamento', tipo: 'prazo', padrao: true, dado: 'prazo_medio', ordem: 'prazo_medio' },
		ajustes: { rotulo: 'Acréscimo / desconto', grupo: 'Acréscimo e desconto', tipo: 'ajustes', padrao: true, dado: 'acrescimo', ordem: 'acrescimo' },
		site: { rotulo: 'Site', grupo: 'Identificação', tipo: 'site', padrao: true, dado: 'site', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		num_parcelas: { rotulo: 'Parcelas', grupo: 'Parcelamento', tipo: 'numero', dado: 'num_parcelas', ordem: 'num_parcelas' },
		dias_entrada: { rotulo: 'Dias até a 1ª parcela', grupo: 'Parcelamento', tipo: 'numero', dado: 'dias_entrada', ordem: 'dias_entrada' },
		intervalo: { rotulo: 'Intervalo (dias)', grupo: 'Parcelamento', tipo: 'numero', dado: 'intervalo', ordem: 'intervalo' },
		acrescimo: { rotulo: '% acréscimo', grupo: 'Acréscimo e desconto', tipo: 'numero', sql: 'NULLIF(cad_fpgt.ACRESCIMO, 0)' },
		desconto: { rotulo: '% desconto', grupo: 'Acréscimo e desconto', tipo: 'numero', sql: 'NULLIF(cad_fpgt.DESCONTO, 0)' },
		desc_maximo: { rotulo: '% desconto adicional máximo', grupo: 'Acréscimo e desconto', tipo: 'numero', dado: 'desc_maximo', ordem: 'desc_maximo' },
		get tipos_rec() {
			return {
				rotulo: 'Tipos de recebimento com taxa', grupo: 'Vínculos', tipo: 'texto',
				sql: `(SELECT GROUP_CONCAT(DISTINCT TRIM(r.NOME) ORDER BY r.NOME SEPARATOR ', ') FROM ${TAXAS()} t
					JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = t.TIPO_REC WHERE t.FORMA_PGTO = cad_fpgt.CODIGO)`,
			};
		},
		get clientes() {
			return { rotulo: 'Clientes vinculados', grupo: 'Vínculos', tipo: 'numero', sql: `(SELECT NULLIF(COUNT(*), 0) FROM ${CLIENTES()} c WHERE c.FORMA_PAGAMENTO_ID = cad_fpgt.CODIGO)` };
		},
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', dado: 'codigo_externo', ordem: 'codigo_externo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Parceladas com acréscimo', definicao: { op: 'E', itens: [{ campo: 'a_vista', operador: 'nao' }, { campo: 'acrescimo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com desconto', definicao: { op: 'E', itens: [{ campo: 'desconto', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem tipo de recebimento com taxa', definicao: { op: 'E', itens: [{ campo: 'tipo_rec', operador: 'vazio' }] } },
	{ nome: 'Liberadas para clientes específicos', definicao: { op: 'E', itens: [{ campo: 'restrita_clientes', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /forma_pagamento/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const tipos = await consultar(`
			SELECT r.CODIGO valor, CONCAT(r.CODIGO, ' - ', TRIM(r.NOME)) texto, r.FILIAL filial, r.ATIVO ativo
			  FROM ${P()}_financeiro.tip_rece r
			 WHERE TRIM(r.NOME) <> ''
			 ORDER BY r.NOME`).catch(() => []);
		// Nome do tipo com a empresa e a situação (montado aqui: colunas latin1 com literais acentuados dão erro de collation)
		const opcoes = { tipo_rec: tipos.map((t) => ({ valor: t.valor, texto: `${t.texto} (empresa ${t.filial})${t.ativo === 'N' ? ' (inativo)' : ''}` })) };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de formas de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
