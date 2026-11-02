const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Veículos > Marcas (controllers/geral/marca_veic.js).
 * A listagem usa o Sequelize sobre cad_marc (apelido "cad_marc"); as subconsultas usam cad_marc.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Veículos e modelos da marca (sem chave estrangeira: o desktop grava 0 para "sem marca")
const VEICULOS = '(SELECT COUNT(*) FROM cad_veic v WHERE v.MARCA = cad_marc.CODIGO)';
const MODELOS = '(SELECT COUNT(*) FROM cad_mode m WHERE m.MARCA = cad_marc.CODIGO)';
const CLIENTES = '(SELECT COUNT(DISTINCT v.CLIENTE) FROM cad_veic v WHERE v.MARCA = cad_marc.CODIGO AND v.CLIENTE > 0)';
const ULTIMO_VEICULO = "(SELECT MAX(v.DATA_CADASTRO) FROM cad_veic v WHERE v.MARCA = cad_marc.CODIGO AND v.DATA_CADASTRO > '1900-01-01')";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'texto', sql: 'cad_marc.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_marc.CODIGO' },
		modelos: { rotulo: 'Modelos da marca', grupo: 'Uso', tipo: 'numero', sql: MODELOS },
		veiculos: { rotulo: 'Veículos da marca', grupo: 'Uso', tipo: 'numero', sql: VEICULOS },
		clientes: { rotulo: 'Clientes com veículos da marca', grupo: 'Uso', tipo: 'numero', sql: CLIENTES },
		ultimo_veiculo: { rotulo: 'Último veículo cadastrado', grupo: 'Uso', tipo: 'data', sql: ULTIMO_VEICULO, ajuda: 'Data de cadastro do veículo mais recente da marca.' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * codigo, marca e contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'marca', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		veiculos: { rotulo: 'Veículos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_veiculos', ordem: 'veiculos' },
		modelos: { rotulo: 'Modelos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_modelos', ordem: 'modelos' },
		clientes: { rotulo: 'Clientes com a marca', grupo: 'Uso', tipo: 'quantidade', sql: CLIENTES },
		ultimo_veiculo: { rotulo: 'Último veículo cadastrado', grupo: 'Uso', tipo: 'data', sql: dataSql(ULTIMO_VEICULO) },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem modelos cadastrados', definicao: { op: 'E', itens: [{ campo: 'modelos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem veículos cadastrados', definicao: { op: 'E', itens: [{ campo: 'veiculos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com veículos cadastrados nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'ultimo_veiculo', operador: 'ultimos_dias', valor: 90 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /marca_veic/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de marcas de veículos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, VEICULOS, MODELOS };
