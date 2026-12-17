/*
 * Valores fixos da Pesagem (Balança) (SAX desktop: _Shared/Pesagem.pas, TfrmPesagem; o cadastro
 * _Shared/CadPesagem.pas, TfrmCadPesagem; e o relatório _Shared/RelPesagem.pas).
 */

/** Permissões do desktop (203 - Pesagem balança rodoviária). */
const PERMISSOES = {
	pesar: '203.01',
	manual: '203.02',
	alterar_data: '203.03',
	excluir: '203.04',
	relatorio: '203.05',
	ticket: '203.06',
	// Contatos do cliente: cadastrar origem/destino pela pesagem (btnAddDestinoOrigemClick)
	contatos: '001.06',
};
const NOMES_PERMISSOES = {
	'203.01': 'Faz Pesagem', '203.02': 'Pesagem manual', '203.03': 'Altera Data e/ou Hora', '203.04': 'Excluir Pesagem',
	'203.05': 'Relatório de Pesagem', '203.06': 'Reimprime Ticket',
};

/** Situações de cad_pesagem.ENTRADASAIDA (ENTRADA_SAIDA = as duas pesagens feitas, "finalizada"). */
const SITUACOES = { ENTRADA: 'Entrada', SAIDA: 'Saída', TARA: 'Tara', ENTRADA_SAIDA: 'Finalizada' };
/** Situações em aberto: falta a outra pesagem. */
const EM_ABERTO = ['ENTRADA', 'SAIDA'];

/** Primeira pesagem de um registro novo (cbEntradaSaida do cadastro). */
const ETAPAS_NOVA = { ENTRADA: 'Entrada', SAIDA: 'Saída', TARA: 'Tara' };

/** Forma do peso (TIPO_PESO_1/TIPO_PESO_2). */
const TIPOS_PESO = { AUTOMATICO: 'Automático (balança)', MANUAL: 'Manual' };

/** Tamanhos das colunas de cad_pesagem. */
const TAMANHOS = { placa: 8, revisao: 10, nota: 10, traco: 10, motorista_nome: 150, observacao: 5000 };

/** Tamanhos de cli_cont (origem/destino). */
const TAMANHOS_CONTATO = { identificador: 100, nome: 50, telefone: 15 };

/** Peso máximo aceito (decimal(20,3) cabe muito mais; isto só barra erro de digitação). */
const PESO_MAXIMO = 999999999;

/**
 * Documento e histórico do título a receber do ticket (TContaReceber do btnAprovaClick). O documento do desktop tem 23
 * caracteres; nos bancos com ct_receb.DOCUMENTO de 20, usa a forma curta (o desktop cortava e perdia o número).
 */
const documentoTicket = (id, tamanho = 50) => (tamanho >= 23 ? `TIKET-PESAGEM-${String(id).padStart(9, '0')}` : `PESAGEM-${String(id).padStart(9, '0')}`);
const historicoTicket = (id) => `RECEBIMENTO GERADO ATRAVES DO TIKET DE PESAGEM Nº ${String(id).padStart(9, '0')}`;

/** Período inicial da consulta (dias até hoje). As pesagens em aberto aparecem sempre. */
const DIAS_PERIODO = 30;
/** Máximo de linhas da exportação. */
const LIMITE_EXPORTACAO = 20000;
/** Máximo de pesagens excluídas de uma vez. */
const LIMITE_EXCLUSAO = 200;
/** Termos da busca por placa (o desktop separava até 10 palavras). */
const TERMOS_BUSCA = 10;

module.exports = {
	PERMISSOES, NOMES_PERMISSOES, SITUACOES, EM_ABERTO, ETAPAS_NOVA, TIPOS_PESO, TAMANHOS, TAMANHOS_CONTATO, LIMITE_EXCLUSAO, PESO_MAXIMO,
	documentoTicket, historicoTicket, DIAS_PERIODO, LIMITE_EXPORTACAO, TERMOS_BUSCA,
};
