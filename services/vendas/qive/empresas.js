const b = require('../../financeiro/baixa/banco');

/*
 * Empresas com a integração Qive ativa (a lista do desktop, TListaParametrosIntegracaoQive.getParametrosAtivos) e o
 * CNPJ da empresa ("Apenas CNPJ da filial"), comuns às telas da Qive.
 */

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const formatarDoc = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d);
const semTabela = (e) => /integracao_qive/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && e.message));

/** [{ codigo, texto: '01 - NOME', cnpj formatado }]; vazia quando o banco nem tem a tabela da integração. */
async function empresasAtivas() {
	try {
		const linhas = await b.consultar(`
			SELECT q.EMPRESA_ID AS codigo, TRIM(e.NOME_REDUZ) AS nome, e.CNPJ AS cnpj
			FROM ${b.PRI()}.integracao_qive q LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = q.EMPRESA_ID
			WHERE q.ATIVO = 'S' ORDER BY q.EMPRESA_ID`);
		return linhas.map((l) => ({
			codigo: Number(l.codigo), texto: `${String(l.codigo).padStart(2, '0')} - ${l.nome || ''}`, cnpj: formatarDoc(soDigitos(l.cnpj)),
		}));
	} catch (e) {
		if (semTabela(e)) return [];
		throw e;
	}
}

/** CNPJ da empresa só com dígitos ('' quando não tem). */
async function cnpjDaEmpresa(empresa) {
	const [e] = await b.consultar(`SELECT CNPJ FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: empresa });
	return soDigitos(e && e.CNPJ);
}

module.exports = { empresasAtivas, cnpjDaEmpresa, formatarDoc, soDigitos };
