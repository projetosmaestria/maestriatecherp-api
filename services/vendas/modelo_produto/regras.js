const b = require('../../financeiro/baixa/banco');

/*
 * Modelos de produto (SAX desktop: _Shared/forms_consulta/u_consultaModeloProduto.pas e
 * forms_cadastro/u_cadastroModeloProduto.pas): o modelo que o produto recebe (cad_prod.ID_MODELO) e que sai na
 * impressão de orçamentos e etiquetas. Funções puras: conferência do que a tela manda.
 */

const LIMITE_DESCRICAO = 50;
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

/** Modelo conferido: { DESCRICAO, ATIVO }. Lança ErroBaixa(422) com os problemas. */
function normalizar(d = {}) {
	const problemas = [];
	const descricao = String(d.descricao ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > LIMITE_DESCRICAO) problemas.push(`A descrição vai até ${LIMITE_DESCRICAO} caracteres.`);
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	// O desktop não gravava o "Ativo" (a caixa não era ligada ao banco): aqui a situação é gravada
	return { DESCRICAO: descricao, ATIVO: d.ativo === 'N' ? 'N' : 'S' };
}

module.exports = { LIMITE_DESCRICAO, erro, normalizar };
