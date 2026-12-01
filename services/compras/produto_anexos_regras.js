/*
 * Regras sem banco dos anexos do produto (controllers/compra/produto_anexos.js), separadas para os testes
 * (test/compra/produto_anexos_destaque.test.js). Os tipos aceitos, o limite de 5 MB e a conferência do conteúdo pelos
 * bytes são os mesmos dos anexos de clientes (services/geral/cliente_arquivos_regras.js).
 *
 * Como o SAX desktop grava (Produtos.pas > "Anexar documentos..." abre _Shared/forms_cadastro/u_cadastroAnexos.pas
 * com Tabela = anexos_produto, TabelaItens = anexos_produto_itens e Chave = PRODUTO_ID):
 *   - anexos_produto: um registro por anexo (ITEM sequencial a partir de 1 dentro do produto, DESCRICAO até 50,
 *     TIPO_ARQUIVO = extensão em maiúsculas com ponto, ex.: '.PDF', DATA_CADASTRO/DATA_ALTERACAO);
 *   - anexos_produto_itens: o conteúdo dividido em partes de 2 MB (uDivideJuntaArquivo.pas), em ANEXO_ID = anexos_produto.ID,
 *     lidas na ordem de gravação e juntadas;
 *   - ao baixar, o desktop sugere o nome "<descrição><extensão>".
 * O desktop lê os anexos pelo ITEM (o registro com ITEM 0 não aparece lá): o SAX Web grava o próximo ITEM do produto.
 */
const base = require('../geral/cliente_arquivos_regras');

const TAMANHO_PARTE = 2 * 1024 * 1024;
const MAX_DESCRICAO = 50;

/** Divide o conteúdo em partes de 2 MB, como o desktop (DividirArquivoString). */
function dividir(conteudo, tamanho = TAMANHO_PARTE) {
	const partes = [];
	for (let i = 0; i < conteudo.length; i += tamanho) partes.push(conteudo.subarray(i, i + tamanho));
	return partes;
}

/** Junta as partes lidas de anexos_produto_itens (Buffer, string latin1 ou nulo). */
function juntar(partes) {
	return Buffer.concat((partes || []).filter((p) => p !== null && p !== undefined)
		.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p, 'latin1'))));
}

/** Descrição como o usuário digitou (só aparada): { descricao, erro }. */
function validarDescricao(valor) {
	const descricao = String(valor ?? '').replace(/[\r\n\t]+/g, ' ').trim();
	if (!descricao) return { descricao, erro: 'Descrição: obrigatória.' };
	if (descricao.length > MAX_DESCRICAO) return { descricao, erro: `Descrição: até ${MAX_DESCRICAO} caracteres.` };
	return { descricao, erro: '' };
}

/** Extensão gravada em TIPO_ARQUIVO ('.PDF'); aceita também 'PDF' de registros antigos. */
function extensaoGravada(tipoArquivo) {
	const t = String(tipoArquivo || '').trim().toUpperCase();
	if (!t) return '';
	return t.startsWith('.') ? t : `.${t}`;
}

/** Nome para o download, como o desktop sugere: "<descrição><extensão>". */
function nomeDownload(anexo) {
	const ext = extensaoGravada(anexo && anexo.tipo_arquivo).toLowerCase();
	return `${base.limparNome(anexo && anexo.descricao) || 'anexo'}${ext}`;
}

/** Próximo ITEM do produto (1, 2, 3...), a partir do maior gravado. */
function proximoItem(maior) {
	return Math.max(Number(maior) || 0, 0) + 1;
}

/** Valor gravado em cad_prod.DESTACAR_GRID (enum 'S','N'; nulo vale 'N', como o desktop). */
function destacado(valor) {
	return String(valor || '').trim().toUpperCase() === 'S';
}

module.exports = {
	TAMANHO_PARTE, MAX_DESCRICAO, TAMANHO_MAXIMO: base.TAMANHO_MAXIMO, FORMATOS_ANEXO: base.FORMATOS_ANEXO,
	tipoAnexo: base.tipoAnexo, mimeAnexo: base.mimeAnexo,
	dividir, juntar, validarDescricao, extensaoGravada, nomeDownload, proximoItem, destacado,
};
