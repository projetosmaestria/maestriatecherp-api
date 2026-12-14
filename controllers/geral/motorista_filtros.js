const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Veículos > Motoristas (controllers/geral/motorista.js).
 * A listagem usa o Sequelize sobre cad_motorista (banco público, apelido "cad_motorista"); o vínculo com os veículos
 * (motorista_veiculo) e as pesagens (cad_pesagem) ficam no banco principal. Mantenha CAMPOS e COLUNAS alinhados ao
 * incluir campos no cadastro.
 *
 * Só as pesagens usam o cadastro de motoristas no desktop (_Shared/Pesagem.pas). O motorista do CT-e
 * (cad_cte.ID_MOTORISTA) e o do lote de pedidos (lotes_ped.MOTORISTA) são colaboradores (cad_vend), não este cadastro.
 */

const T = 'cad_motorista';
const PRI = () => bancoEmpresa.banco('principal');

// O desktop grava "0000-00-00" como data vazia
const data = (coluna) => `NULLIF(${T}.${coluna}, '0000-00-00')`;
const CPF_DIGITOS = `REPLACE(REPLACE(REPLACE(COALESCE(${T}.CPF, ''), '.', ''), '-', ''), ' ', '')`;
const VEICULOS = () => `(SELECT COUNT(*) FROM ${PRI()}.motorista_veiculo mv WHERE mv.MOTORISTA_ID = ${T}.ID)`;
const PLACAS = () => `(SELECT GROUP_CONCAT(v.PLACA ORDER BY v.PLACA SEPARATOR ', ') FROM ${PRI()}.motorista_veiculo mv JOIN cad_veic v ON v.CODIGO = mv.VEICULO_ID WHERE mv.MOTORISTA_ID = ${T}.ID)`;
const PESAGENS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_pesagem p WHERE p.MOTORISTA_ID = ${T}.ID)`;
// Situação da CNH pela validade: V vencida, A vence em até 30 dias, OK válida, S sem validade
const SITUACAO_CNH = `(CASE WHEN ${data('VALIDADE')} IS NULL THEN 'S' WHEN ${T}.VALIDADE < CURDATE() THEN 'V'
	WHEN ${T}.VALIDADE <= DATE_ADD(CURDATE(), INTERVAL 30 DAY) THEN 'A' ELSE 'OK' END)`;
const SITUACOES_CNH = { V: 'Vencida', A: 'Vence em até 30 dias', OK: 'Válida', S: 'Sem validade' };
const CATEGORIAS = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];

/** Campos do filtro avançado (todos os campos do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: `${T}.NOME` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID` },
		cpf: { rotulo: 'CPF', grupo: 'Identificação', tipo: 'texto', sql: CPF_DIGITOS, normalizar: 'documento' },
		cnh: { rotulo: 'Número da CNH', grupo: 'CNH', tipo: 'texto', sql: `${T}.CNH`, normalizar: 'digitos' },
		categoria: { rotulo: 'Categoria da CNH', grupo: 'CNH', tipo: 'lista', valorTexto: true, sql: `${T}.CATEGORIA` },
		situacao_cnh: {
			rotulo: 'Situação da CNH', grupo: 'CNH', tipo: 'lista', valorTexto: true, sql: SITUACAO_CNH,
			ajuda: 'Pela validade da CNH em relação a hoje: vencida, vence em até 30 dias, válida ou sem validade informada.',
		},
		validade: { rotulo: 'Validade da CNH', grupo: 'CNH', tipo: 'data', sql: data('VALIDADE') },
		veiculos: { rotulo: 'Quantidade de veículos', grupo: 'Veículos', tipo: 'numero', sql: VEICULOS() },
		placa: {
			rotulo: 'Placa de um veículo', grupo: 'Veículos', tipo: 'texto', sql: `COALESCE(${PLACAS()}, '')`,
			ajuda: 'Placas dos veículos vinculados ao motorista.',
		},
		pesagens: {
			rotulo: 'Pesagens com o motorista', grupo: 'Uso', tipo: 'numero', sql: PESAGENS(),
			ajuda: 'Quantidade de pesagens em que o motorista foi informado (motorista com pesagem não pode ser excluído).',
		},
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: data('DATA_CADASTRO') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, motorista (nome + CPF), cnh (número +
 * categoria), validade (data + selo da situação), contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Motorista', grupo: 'Identificação', tipo: 'motorista', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		cnh: { rotulo: 'CNH', grupo: 'CNH', tipo: 'cnh', padrao: true, dado: 'cnh', ordem: 'cnh' },
		validade: { rotulo: 'Validade', grupo: 'CNH', tipo: 'validade', padrao: true, dado: 'validade', ordem: 'validade' },
		qtd_veiculos: { rotulo: 'Veículos', grupo: 'Veículos', tipo: 'contagem', padrao: true, dado: 'qtd_veiculos', ordem: 'qtd_veiculos' },
		cpf: { rotulo: 'CPF', grupo: 'Identificação', tipo: 'texto', dado: 'cpf', ordem: 'cpf' },
		categoria: { rotulo: 'Categoria', grupo: 'CNH', tipo: 'texto', dado: 'categoria', ordem: 'categoria' },
		situacao_cnh: { rotulo: 'Situação da CNH', grupo: 'CNH', tipo: 'situacao_cnh', sql: SITUACAO_CNH },
		placas: { rotulo: 'Placas', grupo: 'Veículos', tipo: 'texto', sql: PLACAS() },
		pesagens: { rotulo: 'Pesagens', grupo: 'Uso', tipo: 'contagem', sql: PESAGENS() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'CNH vencida', definicao: { op: 'E', itens: [{ campo: 'situacao_cnh', operador: 'em', valor: ['V'] }] } },
	{ nome: 'CNH vence em até 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao_cnh', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Sem veículo vinculado', definicao: { op: 'E', itens: [{ campo: 'veiculos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem CPF', definicao: { op: 'E', itens: [{ campo: 'cpf', operador: 'vazio' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /motorista/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { categoria: CATEGORIAS.map((c) => ({ valor: c, texto: c })), situacao_cnh: doMapa(SITUACOES_CNH) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de motoristas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, SITUACOES_CNH, CATEGORIAS };
