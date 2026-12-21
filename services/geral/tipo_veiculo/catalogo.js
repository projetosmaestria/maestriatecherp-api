const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos tipos de veículo. A listagem é SQL direto sobre
 * publico.cad_tipoveiculo (apelido "t"). Mantenha CAMPOS e COLUNAS alinhados.
 * `est` = o que o banco tem (consulta.estrutura): bancos sem a atualização do desktop não têm VALOR_KM, a previsão de
 * viagem do orçamento ou a carga do produto por tipo; o que falta sai dos campos, das colunas e da conferência de uso.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const COMPLETO = { valorKm: true, ativo: true, veiculos: true, previsoes: true, cargas: true };

// Onde o tipo é usado (as contagens da grid e a conferência da exclusão), só com as tabelas que o banco tem
const USOS = (est = COMPLETO) => [
	{ chave: 'veiculos', rotulo: 'veículo(s)', campo: 'Veículos com o tipo', sql: `(SELECT COUNT(*) FROM ${PUB()}.cad_veic v WHERE v.TIPO_VEICULO_ID = t.ID)` },
	{ chave: 'previsoes', rotulo: 'previsão(ões) de viagem de orçamento', campo: 'Previsões de viagem com o tipo', sql: `(SELECT COUNT(*) FROM ${PRI()}.previsao_viagem_orcamento p WHERE p.TIPO_VEICULO_ID = t.ID)` },
	{ chave: 'cargas', rotulo: 'carga(s) de produto', campo: 'Produtos com carga para o tipo', sql: `(SELECT COUNT(*) FROM ${PRI()}.carga_produto_tipoveiculo c WHERE c.TIPO_VEICULO_ID = t.ID)` },
].filter((u) => est[u.chave]);
const EM_USO = (est = COMPLETO) => {
	const usos = USOS(est);
	return usos.length ? `(${usos.map((u) => `${u.sql} > 0`).join(' OR ')})` : 'FALSE';
};

function campos(est = COMPLETO) {
	const c = {
		codigo: { rotulo: 'Código', grupo: 'Tipo', tipo: 'numero', sql: 't.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Tipo', tipo: 'texto', sql: 't.DESCRICAO' },
		valor_km: { rotulo: 'Valor por km (R$)', grupo: 'Tipo', tipo: 'numero', sql: 'COALESCE(t.VALOR_KM, 0)', ajuda: 'Usado na previsão de viagem do orçamento.' },
		ativo: { rotulo: 'Ativo', grupo: 'Tipo', tipo: 'sn', sql: "COALESCE(t.ATIVO, 'S')", ajuda: 'Inativo fica fora da sugestão de veículos do orçamento.' },
		...Object.fromEntries(USOS(est).map((u) => [u.chave, { rotulo: u.campo, grupo: 'Uso', tipo: 'numero', sql: u.sql }])),
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: `IF(${EM_USO(est)}, 'S', 'N')`, ajuda: 'Usado em veículos, previsões de viagem ou cargas de produto.' },
	};
	if (!est.valorKm) delete c.valor_km;
	if (!est.ativo) delete c.ativo;
	return c;
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código e descrição) mais o valor por km e onde o tipo é
 * usado. Tipos próprios: tipo (descrição), uso.
 */
function colunas(est = COMPLETO) {
	const c = {
		codigo: { rotulo: 'Cód.', grupo: 'Tipo', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Tipo', tipo: 'tipo', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		valor_km: { rotulo: 'Valor por km', grupo: 'Tipo', tipo: 'moeda', padrao: true, dado: 'valor_km', ordem: 'valor_km' },
		ativo: { rotulo: 'Ativo', grupo: 'Tipo', tipo: 'sn', dado: 'ativo', ordem: 'ativo' },
		uso: { rotulo: 'Uso', grupo: 'Uso', tipo: 'uso', padrao: true, dado: 'uso', ...(est.veiculos ? { ordem: 'veiculos' } : {}) },
	};
	if (!est.valorKm) delete c.valor_km;
	if (!est.ativo) delete c.ativo;
	return c;
}

const ORDENACOES = () => ({
	codigo: ['t.ID'], descricao: ['t.DESCRICAO'], valor_km: ['COALESCE(t.VALOR_KM, 0)'], ativo: ["COALESCE(t.ATIVO, 'S')"], veiculos: [USOS({ veiculos: true })[0].sql],
});

const ATALHOS = [
	{ nome: 'Em uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Sem valor por km', definicao: { op: 'E', itens: [{ campo: 'valor_km', operador: 'igual', valor: 0 }] } },
];

module.exports = { PUB, PRI, COMPLETO, USOS, EM_USO, campos, colunas, ORDENACOES, ATALHOS };
