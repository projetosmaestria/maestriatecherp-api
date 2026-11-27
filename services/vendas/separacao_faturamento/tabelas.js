/*
 * Valores fixos da Separação de Faturamento (SAX desktop: VENDAS/SeparacaoFatur.pas, TForm_SeparacaoFatur, e a
 * separação dos produtos VENDAS/SeparFatur.pas, TForm_SeparFatur).
 */

/** Permissão do desktop (370 - Separação de faturamentos): só a de acesso existe e vale para separar e estornar. */
const PERMISSOES = { acessar: '370.01' };
const NOMES_PERMISSOES = { '370.01': 'Acessar' };

/** Situação da expedição do faturamento (cad_nf.SIT_EXPED), os filtros "Situações" do desktop. */
const SITUACOES_EXPEDICAO = { N: 'Não expedido', P: 'Expedido parcialmente', I: 'Expedido integralmente' };

/** Situação da separação (cad_nf.SIT_SEPAR). */
const SITUACOES_SEPARACAO = { N: 'Não separado', P: 'Separado parcialmente', I: 'Separado integralmente' };

/** Tipos de transação que a tela lista (saída com produtos: devolução, outra, transferência e venda). */
const TIPOS = { V: 'Venda/Prestação', D: 'Devolução', T: 'Transferência', O: 'Outra' };

/** Situação da expedição (expedicoes.SITUACAO). */
const SITUACOES_EXPEDICOES = { A: 'Aguardando entrega', E: 'Entregue' };

/** Situação da NF-e (cad_nf.SITUACAO_NFE), como a aba "Dados da NF-e" do desktop. */
const SITUACOES_NFE = { T: 'Transmitida (aguardando)', R: 'Rejeitada', P: 'Pendente de transmissão', A: 'Autorizada', D: 'Denegada', C: 'Cancelada' };

/** Casas das quantidades guardadas (mvto_produtos.QTDE_SEPARADA): o desktop gravava com 6 casas. */
const CASAS_QUANTIDADE = 6;

/** Termos da busca (o desktop trocava espaço por %; aqui cada palavra é um termo). */
const TERMOS_BUSCA = 6;
const LIMITE_EXPORTACAO = 20000;

module.exports = {
	PERMISSOES, NOMES_PERMISSOES, SITUACOES_EXPEDICAO, SITUACOES_SEPARACAO, TIPOS, SITUACOES_EXPEDICOES, SITUACOES_NFE,
	CASAS_QUANTIDADE, TERMOS_BUSCA, LIMITE_EXPORTACAO,
};
