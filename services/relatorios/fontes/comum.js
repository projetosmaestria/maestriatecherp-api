const mysql = require('mysql2');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');

/* Peças comuns das fontes do gerador de relatórios (fontes/index.js). */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;

const dataSql = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const limpo = (expr) => `NULLIF(TRIM(${expr}), '')`;
const nomePessoa = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), TRIM(${a}.APELIDO))`;
const nomeFornecedor = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), TRIM(${a}.RAZAO_SOCIAL))`;
const casos = (expr, mapa) => `CASE ${expr} ${Object.entries(mapa).map(([k, t]) => `WHEN '${k}' THEN '${t}'`).join(' ')} END`;
/** Nome de um cadastro pela chave (0 = sem vínculo, como o desktop grava). */
const nomeDe = (tabela, coluna, { chave = 'CODIGO', nome = 'NOME' } = {}) => `(SELECT ${limpo(`x.${nome}`)} FROM ${tabela} x WHERE x.${chave} = ${coluna} AND ${coluna} > 0)`;

const texto = (rotulo, grupo, sql, extra = {}) => ({ rotulo, grupo, tipo: 'texto', sql, ...extra });
/** Cadastro ligado por código: agrupa pelo código, mostra o nome. */
const vinculo = (rotulo, grupo, coluna, nome, vazio, extra = {}) => texto(rotulo, grupo, nome, { chave: `NULLIF(${coluna}, 0)`, vazio, ...extra });
const data = (rotulo, coluna, grupo = 'Datas') => ({ rotulo, grupo, tipo: 'data', sql: `DATE_FORMAT(${dataSql(coluna)}, '%Y-%m-%d')`, data: dataSql(coluna), vazio: 'Sem data' });
const medida = (tipo) => (rotulo, grupo, sql, extra = {}) => ({ rotulo, grupo, tipo, sql, medida: sql, agrupa: false, ...extra });
const moeda = medida('moeda');
const quantidade = medida('quantidade');
const sn = (rotulo, grupo, sql) => ({ rotulo, grupo, tipo: 'sn', sql });

/** Nome fantasia da empresa (coluna = a FILIAL do registro). */
const empresa = (grupo, coluna) => texto('Empresa', grupo, `(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) FROM ${PRI()}.empresas e WHERE e.FILIAL = ${coluna})`,
	{ chave: coluna, vazio: 'Sem empresa' });

const semAnd = (sql) => String(sql || '').replace(/^\s*AND\s+/i, '');

/** Põe os valores (escapados) no lugar dos :nomes do SQL de uma tela; nome sem valor é erro, nunca passa em branco. */
const comValores = (sql, valores) => String(sql).replace(/:([A-Za-z_]\w*)/g, (_, nome) => {
	if (!Object.prototype.hasOwnProperty.call(valores, nome)) throw new Error(`Valor não informado no SQL da fonte: ${nome}`);
	return [].concat(valores[nome]).map((v) => mysql.escape(v)).join(', ');
});

/** Opções de empresa só com as liberadas ao usuário. */
async function soLiberadas(req, lista) {
	const liberadas = await filiais.permitidas(req);
	return liberadas && lista ? lista.filter((o) => liberadas.includes(Number(o.valor))) : lista;
}
const AVISO_SEM_EMPRESA = 'Nenhuma empresa está liberada para você, por isso o relatório sai vazio.';
async function avisoEmpresas(req) {
	const liberadas = await filiais.permitidas(req);
	return liberadas && !liberadas.length ? AVISO_SEM_EMPRESA : null;
}

/** { listas, disponiveis } a partir da resposta do catálogo do filtro avançado de uma tela. */
function doCatalogo(campos) {
	const listas = {};
	for (const c of campos || []) if (c.opcoes) listas[c.campo] = c.opcoes;
	return { listas, disponiveis: campos ? new Set(campos.map((c) => c.campo)) : null };
}

/** Mensagem do 403 no padrão das telas. */
const negado = (oque, caminho, funcao, codigo) => ({
	negado: `Você não tem permissão para ${oque}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${funcao} (${codigo})</small>`,
	permissao: codigo,
});

module.exports = {
	P, PRI, PUB, dataSql, limpo, nomePessoa, nomeFornecedor, casos, nomeDe, texto, vinculo, data, moeda, quantidade, sn, empresa,
	semAnd, comValores, soLiberadas, avisoEmpresas, doCatalogo, negado,
};
