/*
 * Tabelas de domínio das expedições (SAX desktop: VENDAS/Expedicoes.pas, CadExpedicao.pas, ExpedicoesPendentes.pas e
 * RelExpedicoes.pas, permissão 356 - Mapas de entrega).
 */

// Permissões da tela (as mesmas do menu e dos botões do desktop)
const PERMISSOES = {
	consultar: '356.01', nova: '356.02', alterar: '356.03', excluir: '356.04', relatorios: '356.05', situacao: '356.06',
};
const NOMES_PERMISSOES = {
	'356.01': 'Consultar', '356.02': 'Novo', '356.03': 'Alterar', '356.04': 'Excluir', '356.05': 'Relatórios', '356.06': 'Alterar situação',
};

// expedicoes.SITUACAO (ENUM 'A','E'): as caixas "Aguardando" e "Entregue" da listagem do desktop
const SITUACOES = { A: 'Aguardando entrega', E: 'Entregue' };

// expedicoes.SIT_SEPAR e cad_nf.SIT_SEPAR / SIT_EXPED
const SEPARACAO = { N: 'Não separado', P: 'Separado parcialmente', I: 'Separado integralmente' };
const EXPEDICAO_NOTA = { N: 'Não expedida', P: 'Expedida parcialmente', I: 'Expedida integralmente' };

// cad_nf.SITUACAO_NFE (o CASE da grid de notas do desktop, Expedicoes.dfm)
const SITUACOES_NFE = {
	N: 'Não transmitida', T: 'Transmitida (aguardando a SEFAZ)', R: 'Rejeitada', P: 'Pendente de transmissão', A: 'Autorizada', D: 'Denegada', C: 'Cancelada',
};

// Nome do documento no canhoto, pelo modelo da série (series.MOD_SINTEGRA)
const DOCUMENTOS = { 55: 'NF-e', 65: 'NFC-e' };

// transacoes.TIPO do combo "Tipo" da busca de notas (o desktop tinha "INDUSTRIAL." = 'I', que não existe na tabela)
const TIPOS_TRANSACAO = { D: 'Devolução', T: 'Transferência', V: 'Venda', O: 'Outros' };

// O que a expedição pode fazer em cada situação (Alterar, Excluir, Entregue e Aguardando do desktop)
const ACOES = {
	alterar: ['A'],
	entregar: ['A'],
	aguardar: ['E'],
	excluir: ['A'],
};

// Relatório de expedições (TRel_Expedicoes): uma linha por nota ou os produtos somados
const AGRUPAMENTOS_RELATORIO = { faturamento: 'Faturamento', produto: 'Produto' };

// Integrações avisadas na entrega (Entregue1Click do desktop, uFuncoesIntegracoes.pas)
const INTEGRACOES = {
	precode: { api: 'PRECODE', objeto: 'EXPEDICAO_NOTA_FISCAL', prioridade: 18 },
	anymarket: { api: 'ANYMARKET', objeto: 'RASTREIO_TRANSPORTADORA', prioridade: 20 },
};

module.exports = {
	PERMISSOES, NOMES_PERMISSOES, SITUACOES, SEPARACAO, EXPEDICAO_NOTA, SITUACOES_NFE, DOCUMENTOS, TIPOS_TRANSACAO, ACOES, AGRUPAMENTOS_RELATORIO, INTEGRACOES,
};
