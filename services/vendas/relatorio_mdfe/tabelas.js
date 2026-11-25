const { SITUACOES } = require('../mdfe_tabelas');

/*
 * Constantes do Relatório MDF-e (SAX desktop: _Shared/forms_relatorio/u_relatoriosMDFe.pas e relatorioMdfe.fr3).
 * Situações iguais às do gerenciador de MDF-e; o desktop só deixava marcar seis (sem "pendente" e "transmitido").
 */

const PERMISSOES = { acessar: '033.01' };

// Situações marcadas ao abrir a tela, como no desktop
const SITUACOES_PADRAO = ['A', 'N', 'D', 'R', 'C', 'E'];

// Agrupar por (cmbAgrupar do desktop: 0 não agrupar, 1 motorista, 2 veículo, 3 período)
const AGRUPAMENTOS = { nenhum: 'Não agrupar', motorista: 'Motorista', veiculo: 'Veículo', periodo: 'Período' };
// Periodicidade do agrupamento por período (rdgPeriodicidade: 0 diário, 1 semanal, 2 mensal)
const PERIODICIDADES = { diario: 'Diário', semanal: 'Semanal', mensal: 'Mensal' };

// Período máximo de uma consulta (o relatório traz cada MDF-e com os documentos)
const MAXIMO_DIAS = 400;

module.exports = { PERMISSOES, SITUACOES, SITUACOES_PADRAO, AGRUPAMENTOS, PERIODICIDADES, MAXIMO_DIAS };
