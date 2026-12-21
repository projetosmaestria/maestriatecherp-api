/*
 * Mala direta de clientes: leitura no banco (listagem da tela, opções dos filtros e os registros da etiqueta).
 * Regras e SQL montado em ./regras.js. Cliente não pertence a uma empresa: não há filtro de filial liberada.
 */
const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const bancos = () => ({ pub: PUB(), pri: PRI() });

const limpo = (v) => {
	if (v === null || v === undefined) return '';
	const t = String(v).trim();
	return /[1-9a-zà-ú]/i.test(t) ? t : '';
};
const juntar = (partes, sep) => partes.map(limpo).filter(Boolean).join(sep);
// O desktop grava o código do país (1058 = Brasil); o nome vem de publico.paises
const pais = (r) => (String(r.P_PAIS_COD || '').trim() === '1058' || !String(r.P_PAIS_COD || '').trim() ? 'Brasil' : limpo(r.P_PAIS_NOME) || limpo(r.P_PAIS_COD));

/** Linha do banco → registro da grid (o mesmo que a etiqueta imprime). */
function registro(r) {
	const socio = r.SOCIO_ID ? Number(r.SOCIO_ID) : null;
	return {
		id: socio || Number(r.P_CODIGO), cliente: Number(r.P_CODIGO), socio_id: socio,
		nome: limpo(r.P_NOME), apelido: limpo(r.P_APELIDO), contato: limpo(r.CONTATO), documento: limpo(r.P_DOC), ie_rg: limpo(r.P_IE),
		endereco: juntar([r.P_ENDERECO, r.P_NUMERO], ', '), complemento: limpo(r.P_COMPL), bairro: limpo(r.P_BAIRRO), cep: limpo(r.P_CEP),
		cidade_uf: juntar([r.P_CIDADE, r.P_UF], ' - '), pais: pais(r), telefone: limpo(r.P_FONE), email: limpo(r.P_EMAIL),
		vendedor_codigo: Number(r.VEND_CODIGO) > 0 ? Number(r.VEND_CODIGO) : null, vendedor: limpo(r.VEND_NOME), vendedor_apelido: limpo(r.VEND_APELIDO),
		nascimento: r.P_NASC || '', ativo: r.ATIVO === 'N' ? 'N' : 'S', pessoa: r.FIS_JUR === 'F' ? 'FISICA' : 'JURIDICA',
		socio: limpo(r.SOCIO), socio_cpf: limpo(r.SOCIO_CPF), socio_nascimento: r.SOCIO_NASC || '',
	};
}

/**
 * Listagem da tela: todos os que atendem (até MAX_LISTAGEM), com o total. A tela marca, edita cópias/quantidade/dados
 * adicionais e manda os escolhidos para POST /etiquetas/gerar (origem CLIENTE).
 */
async function listar(f) {
	const b = bancos();
	const { sql, replacements } = regras.condicoes(f, b);
	const linhas = await consultar(`${regras.selecao(f, b)}
		WHERE ${sql}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${regras.MAX_LISTAGEM + 1}`, replacements);
	const truncado = linhas.length > regras.MAX_LISTAGEM;
	const data = linhas.slice(0, regras.MAX_LISTAGEM).map(registro);
	return {
		data, total: data.length, truncado,
		avisos: truncado ? [`Mais de ${regras.MAX_LISTAGEM.toLocaleString('pt-BR')} registros: só os primeiros foram listados. Refine os filtros.`] : [],
	};
}

/**
 * Linhas para a etiqueta (origem CLIENTE): os códigos de cliente ou, com tipo SOCIOS, os códigos de cli_socios.
 * Só o endereço e o tipo importam aqui (os filtros já foram aplicados na listagem).
 */
async function linhasDaEtiqueta(ids, { endereco = 'PRINCIPAL', tipo = 'CLIENTES' } = {}) {
	if (!ids.length) return [];
	const f = { endereco: regras.ENDERECOS[endereco] ? endereco : 'PRINCIPAL', tipo: tipo === 'SOCIOS' ? 'SOCIOS' : 'CLIENTES' };
	const coluna = f.tipo === 'SOCIOS' ? 'CS.CODIGO' : 'C.CODIGO';
	return consultar(`${regras.selecao(f, bancos())}
		WHERE ${coluna} IN (:ids)
		ORDER BY FIELD(${coluna}, :ids)`, { ids });
}

/** Opções dos filtros: atividades, regiões com as sub-regiões, redes/grupos, formas de pagamento, cidades e estados. */
async function opcoes() {
	const pub = PUB();
	const [atividades, regioes, subregioes, redes, formas, cidades, estados] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${pub}.cad_ativ WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${pub}.regioes WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT CODIGO codigo, REGIAO regiao, TRIM(NOME) nome FROM ${pub}.subregioes WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${pub}.redes_grupos WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${pub}.cad_fpgt WHERE CODIGO > 0 ORDER BY DESCRICAO`),
		consultar(`SELECT DISTINCT TRIM(CIDADE) nome FROM ${pub}.cad_clie WHERE TRIM(CIDADE) <> '' ORDER BY 1`),
		consultar(`SELECT DISTINCT UPPER(TRIM(ESTADO)) nome FROM ${pub}.cad_clie WHERE TRIM(ESTADO) <> '' ORDER BY 1`),
	]);
	return {
		atividades,
		regioes: regioes.map((r) => ({ ...r, subregioes: subregioes.filter((s) => Number(s.regiao) === Number(r.codigo)).map(({ regiao, ...s }) => s) })),
		// Sub-região de região apagada (órfã) ainda filtra
		subregioes_sem_regiao: subregioes.filter((s) => !regioes.some((r) => Number(r.codigo) === Number(s.regiao))).map(({ regiao, ...s }) => s),
		redes_grupos: redes, formas_pagamento: formas,
		cidades: cidades.map((c) => c.nome), estados: estados.map((e) => e.nome),
	};
}

module.exports = { listar, linhasDaEtiqueta, opcoes, registro, pais };
