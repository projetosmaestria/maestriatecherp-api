const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Veículos > Modelos (controllers/geral/modelo_veic.js).
 * A listagem usa o Sequelize sobre cad_mode (apelido "cad_mode"); as subconsultas usam cad_mode.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Veículos do modelo (sem chave estrangeira: o desktop grava 0 para "sem modelo")
const VEICULOS = '(SELECT COUNT(*) FROM cad_veic v WHERE v.MODELO = cad_mode.CODIGO)';
const CLIENTES = '(SELECT COUNT(DISTINCT v.CLIENTE) FROM cad_veic v WHERE v.MODELO = cad_mode.CODIGO AND v.CLIENTE > 0)';
const ULTIMO_VEICULO = "(SELECT MAX(v.DATA_CADASTRO) FROM cad_veic v WHERE v.MODELO = cad_mode.CODIGO AND v.DATA_CADASTRO > '1900-01-01')";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Modelo', grupo: 'Identificação', tipo: 'texto', sql: 'cad_mode.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_mode.CODIGO' },
		marca: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'lista', sql: 'cad_mode.MARCA', semValor: '(cad_mode.MARCA = 0)' },
		veiculos: { rotulo: 'Veículos com o modelo', grupo: 'Uso', tipo: 'numero', sql: VEICULOS },
		clientes: { rotulo: 'Clientes com veículos do modelo', grupo: 'Uso', tipo: 'numero', sql: CLIENTES },
		ultimo_veiculo: { rotulo: 'Último veículo cadastrado', grupo: 'Uso', tipo: 'data', sql: ULTIMO_VEICULO, ajuda: 'Data de cadastro do veículo mais recente com o modelo.' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * codigo, modelo, marca e veiculos.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Modelo', grupo: 'Identificação', tipo: 'modelo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		marca: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'marca', padrao: true, dado: 'marca', ordem: 'marca' },
		veiculos: { rotulo: 'Veículos', grupo: 'Uso', tipo: 'veiculos', padrao: true, dado: 'qtd_veiculos', ordem: 'veiculos' },
		clientes: { rotulo: 'Clientes com o modelo', grupo: 'Uso', tipo: 'quantidade', sql: CLIENTES },
		ultimo_veiculo: { rotulo: 'Último veículo cadastrado', grupo: 'Uso', tipo: 'data', sql: dataSql(ULTIMO_VEICULO) },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem veículos cadastrados', definicao: { op: 'E', itens: [{ campo: 'veiculos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com veículos cadastrados nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'ultimo_veiculo', operador: 'ultimos_dias', valor: 90 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /modelo_veic/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const marcas = await consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${P()}_publico.cad_marc WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []);
		const opcoes = { marca: marcas };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de modelos de veículos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, VEICULOS };
