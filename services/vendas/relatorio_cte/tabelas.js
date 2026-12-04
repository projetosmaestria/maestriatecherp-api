/*
 * Valores fixos do Relatório CTE (TFrm_RelatorioCTE e relatorioCTE.fr3 do desktop). As descrições são as do relatório
 * FastReport; o tomador "4" (outros) aparece como "Outro", como na planilha do desktop.
 */

const SITUACOES = { N: 'Não transmitida', T: 'Transmitida', R: 'Rejeitada', P: 'Pendente', A: 'Autorizada', D: 'Denegada', C: 'Cancelada' };
const TIPOS_CTE = { 0: 'Normal', 1: 'Complemento de valores', 2: 'Anulação', 3: 'Substituição' };
const MODAIS = { 1: 'Rodoviário', 2: 'Aéreo', 3: 'Aquaviário', 4: 'Ferroviário', 5: 'Dutoviário', 6: 'Multimodal' };
const TIPOS_SERVICO = { 0: 'Normal', 1: 'Subcontratação', 2: 'Redespacho', 3: 'Redespacho intermediário', 4: 'Serviço vinculado a multimodal' };
const TOMADORES = { 0: 'Remetente', 1: 'Expedidor', 2: 'Recebedor', 3: 'Destinatário', 4: 'Outro' };

/** Filtro por cliente (os botões Tomador, Remetente e Destinatário do desktop): coluna do CT-e e rótulo. */
const PAPEIS = {
	tomador: { coluna: 'LIG_ID_TOMADOR', rotulo: 'Tomador' },
	remetente: { coluna: 'ID_REMETENTE', rotulo: 'Remetente' },
	destinatario: { coluna: 'ID_DESTINATARIO_CLIENTE', rotulo: 'Destinatário' },
};

/** Grupo "Tomador" do desktop: interno é o tomador com o mesmo CPF/CNPJ do emitente. */
const ORIGENS_TOMADOR = { todos: 'Todos', interno: 'Interno', externo: 'Externo' };
/** Grupo "Notas Fiscais" do desktop: interno é o CT-e emitido no SAX, externo o importado do XML. */
const ORIGENS_CTE = { todos: 'Todos', interno: 'Emitido no MaestriaTech', externo: 'Importado do XML' };

module.exports = { SITUACOES, TIPOS_CTE, MODAIS, TIPOS_SERVICO, TOMADORES, PAPEIS, ORIGENS_TOMADOR, ORIGENS_CTE };
