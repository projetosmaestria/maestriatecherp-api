/*
 * Indicadores de atendimento e suporte ao cliente (perfil Serviços por assinatura).
 *
 * O sistema ainda não tem cadastro de chamados de suporte (abertura, prazo combinado, primeira resposta, encerramento
 * e reabertura): nas bases só existem os atendimentos de conversa das integrações de mensagens, sem prazo nem
 * situação. Por isso estes indicadores ficam definidos, sem cálculo, até os chamados entrarem.
 */
const SEM_CHAMADOS = 'O sistema ainda não tem cadastro de chamados de suporte (abertura, prazo, primeira resposta, encerramento e reabertura)';
const MODULO = 'Chamados';

const pendente = (dados, motivo = SEM_CHAMADOS) => ({ ...dados, modulo: MODULO, calculo: null, pendente: motivo });

module.exports = [
	pendente({
		chave: 'chamados_no_prazo', nome: 'Chamados resolvidos no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Suporte',
		origem: 'Chamados',
		formula: 'Chamados encerrados dentro do prazo combinado ÷ chamados encerrados',
	}),
	pendente({
		chave: 'contas_em_risco', nome: 'Contas em risco', unidade: 'numero', sentido: 'MENOR', perspectiva: 'CLIENTES', area: 'Sucesso do cliente',
		origem: 'Chamados críticos, atrasos de pagamento e falta de uso',
		formula: 'Clientes com dois ou mais sinais de risco',
	}, 'Dos três sinais de risco, só o atraso de pagamento existe no sistema: faltam os chamados críticos e o registro de uso pelo cliente'),
	pendente({
		chave: 'custo_atendimento_por_conta', nome: 'Custo de atendimento por conta', unidade: 'moeda', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Suporte',
		origem: 'Horas de suporte e centros de custo',
		formula: 'Custo do suporte ÷ clientes com contrato ativo',
	}, 'Falta uma configuração que diga quais planos financeiros ou centros de custo são do suporte, e o lançamento das horas de suporte'),
	pendente({
		chave: 'tempo_primeira_resposta', nome: 'Tempo da primeira resposta', unidade: 'horas', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Suporte',
		origem: 'Chamados',
		formula: 'Média de horas entre a abertura do chamado e a primeira resposta',
	}),
	pendente({
		chave: 'chamados_reabertos', nome: 'Chamados reabertos', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Suporte',
		origem: 'Chamados',
		formula: 'Chamados reabertos ÷ chamados encerrados',
	}),
	pendente({
		chave: 'contas_risco_com_contato', nome: 'Contas em risco com contato feito', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Sucesso do cliente',
		origem: 'Contatos registrados no cliente',
		formula: 'Contas em risco com contato no período ÷ contas em risco',
	}, 'Depende do indicador "Contas em risco", que ainda não tem como ser calculado'),
];
