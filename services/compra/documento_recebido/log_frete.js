const auditoria = require('../../../utils/auditoria');

/* Log de auditoria do frete lançado por CT-e (Documentos fiscais recebidos e Conhecimentos de Transporte Qive). */

const LOG_FRETE = {
	tabela: 'cad_nf', entidade: 'Faturamento',
	rotulos: { filial: 'Empresa', numero_nf: 'Número', codigo_cli_for: 'Código do cliente/fornecedor', cfop: 'CFOP', total_nf: 'Total da nota', parcelas: 'Parcelas', origem: 'Origem' },
};
const LOG_TITULO = { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: { documento: 'Documento', valor: 'Valor', vencimento: 'Vencimento', fornecedor: 'Fornecedor' } };

/** Registra a nota e a conta a pagar de um CT-e lançado. x: item de resultados de cte.lancar com ok = true. */
async function registrar(req, empresa, x, origem) {
	await auditoria.registrar(req, {
		...LOG_FRETE, registroId: x.nota, acao: 'I', descricao: `nº ${x.numero}`,
		depois: { filial: empresa, numero_nf: x.numero, codigo_cli_for: x.fornecedor.codigo, cfop: x.cfop, total_nf: x.valor, parcelas: x.titulo ? '1 parcela(s)' : '', origem },
	});
	if (!x.titulo) return;
	await auditoria.registrar(req, {
		...LOG_TITULO, registroId: x.titulo.codigo, acao: 'I', descricao: `doc. ${x.titulo.documento}`,
		depois: { documento: x.titulo.documento, valor: x.titulo.valor, vencimento: x.titulo.vencimento, fornecedor: x.titulo.fornecedor },
	});
}

module.exports = { registrar };
