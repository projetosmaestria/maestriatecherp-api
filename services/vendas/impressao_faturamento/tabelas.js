/*
 * Tabelas da impressão de faturamentos em lote (TForm_ImpressaoFatur do desktop).
 */

// O que traz a lista: filtros (empresa, emissão, transação, série...), uma ordem de faturamento ou uma expedição
const MODOS = { filtros: 'Outros filtros', ordem: 'Ordem de faturamento', expedicao: 'Expedição' };

// Tipo da transação (transacoes.TIPO, ENUM), na ordem do combo do desktop (que filtrava pela posição: 7 = V)
const TIPOS_TRANSACAO = {
	L: 'Complemento', C: 'Compra/aquisição', H: 'Conhecimento de transporte', D: 'Devolução', O: 'Outra',
	T: 'Transferência', V: 'Venda/prestação', P: 'Permuta',
};

// Séries que a tela lista (series.TIPO_IMPR) e o que o SAX Web imprime de cada uma
const TIPOS_IMPRESSAO = {
	DN: { rotulo: 'DANFE (NF-e)', web: true },
	PE: { rotulo: 'Personalizada', web: false },
	DS: { rotulo: 'DANFSe (NFS-e)', web: false },
};

const SITUACOES_NFE = {
	N: 'Não transmitida', T: 'Transmitida (aguardando a Receita)', R: 'Rejeitada', P: 'Pendente de transmissão',
	A: 'Autorizada', D: 'Denegada', C: 'Cancelada',
};

const ORDENACOES_TELA = { numero: 'Número', cliente: 'Cliente e emissão' };
const LOCALIDADE_OPERADORES = { igual: 'Igual a', diferente: 'Diferente de' };

// Faturamentos por impressão (o desktop imprimia tudo o que estivesse marcado, um a um)
const LIMITE_IMPRESSAO = 100;

module.exports = { MODOS, TIPOS_TRANSACAO, TIPOS_IMPRESSAO, SITUACOES_NFE, ORDENACOES_TELA, LOCALIDADE_OPERADORES, LIMITE_IMPRESSAO };
