/*
 * Mala direta de veículos: leitura no banco (listagem, opções dos filtros e os registros da etiqueta). Veículo e cliente
 * não pertencem a uma empresa: não há filtro de filial liberada.
 */
const { PUB, consultar, numero } = require('../banco');
const { MAX_LISTAGEM, limitar, limpo } = require('../comum');
const regras = require('./regras');

/** SELECT comum à listagem e à etiqueta (prefixo P_ = pessoa, como services/etiquetas/dados.js). */
const selecao = () => `SELECT V.CODIGO, V.PLACA, V.ANO, V.COMBUSTIVEL, V.FROTA, MO.DESCRICAO MODELO, MA.DESCRICAO MARCA,
		C.CODIGO P_CODIGO, C.NOME P_NOME, C.APELIDO P_APELIDO, C.CPF P_DOC, C.RG P_IE, C.ENDERECO P_ENDERECO, C.NUMERO P_NUMERO,
		C.COMPLEMENTO P_COMPL, C.BAIRRO P_BAIRRO, C.CEP P_CEP, C.CIDADE P_CIDADE, C.ESTADO P_UF, C.PAIS P_PAIS, C.TELEFONE_COM P_FONE,
		C.TELEFONE_RES P_FONE_RES, C.CELULAR P_CELULAR, C.ATIVO
	FROM ${PUB()}.cad_veic V
	LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = V.CLIENTE AND V.CLIENTE > 0
	LEFT JOIN ${PUB()}.cad_mode MO ON MO.CODIGO = V.MODELO AND V.MODELO > 0
	LEFT JOIN ${PUB()}.cad_marc MA ON MA.CODIGO = V.MARCA AND V.MARCA > 0`;

const juntar = (partes, sep) => partes.map(limpo).filter(Boolean).join(sep);

/** Linha do banco → linha da grid. */
function linhaDaGrid(r) {
	return {
		id: numero(r.CODIGO), codigo: numero(r.CODIGO), placa: limpo(r.PLACA), modelo: limpo(r.MODELO), marca: limpo(r.MARCA), ano: limpo(r.ANO),
		combustivel: limpo(r.COMBUSTIVEL), frota: limpo(r.FROTA), cliente: numero(r.P_CODIGO), nome: limpo(r.P_NOME), apelido: limpo(r.P_APELIDO),
		documento: limpo(r.P_DOC), endereco: juntar([juntar([r.P_ENDERECO, r.P_NUMERO], ', '), r.P_COMPL], ' - '), bairro: limpo(r.P_BAIRRO),
		cep: limpo(r.P_CEP), cidade_uf: juntar([r.P_CIDADE, r.P_UF], ' - '), telefone: limpo(r.P_FONE),
		cliente_ativo: r.ATIVO === 'N' ? 'N' : 'S', copias: 1,
	};
}

async function listar(f) {
	const { sql, replacements } = regras.condicoes(f, PUB());
	const achados = await consultar(`${selecao()}
		WHERE ${sql}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${MAX_LISTAGEM + 1}`, replacements);
	const { linhas, truncado, avisos } = limitar(achados, 'veículos');
	return { data: linhas.map(linhaDaGrid), total: linhas.length, truncado, avisos };
}

/** Veículos da etiqueta (origem VEICULO), na ordem pedida. */
async function linhasDaEtiqueta(ids) {
	if (!ids.length) return [];
	return consultar(`${selecao()}
		WHERE V.CODIGO IN (:ids)
		ORDER BY FIELD(V.CODIGO, :ids)`, { ids });
}

/** Atividades, cidades e estados (dos clientes com veículo). */
async function opcoes() {
	const pub = PUB();
	const comVeiculo = `EXISTS (SELECT 1 FROM ${pub}.cad_veic V WHERE V.CLIENTE = C.CODIGO)`;
	const [atividades, cidades, estados] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${pub}.cad_ativ WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT DISTINCT TRIM(C.CIDADE) nome FROM ${pub}.cad_clie C WHERE TRIM(C.CIDADE) <> '' AND ${comVeiculo} ORDER BY 1`),
		consultar(`SELECT DISTINCT UPPER(TRIM(C.ESTADO)) nome FROM ${pub}.cad_clie C WHERE TRIM(C.ESTADO) <> '' AND ${comVeiculo} ORDER BY 1`),
	]);
	return { atividades, cidades: cidades.map((c) => c.nome), estados: estados.map((e) => e.nome) };
}

module.exports = { listar, linhasDaEtiqueta, opcoes, linhaDaGrid };
