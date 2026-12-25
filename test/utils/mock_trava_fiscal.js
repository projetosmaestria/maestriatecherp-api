/*
 * Trava do mês fiscal fechado simulada, para testes sem banco:
 *   jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
 * `estado.fechado = true` faz todo documento ser de um mês fechado (volte para false no fim do teste). A trava de verdade é
 * testada em test/contabil/trava_documentos.test.js.
 */
// global: vale também para os módulos recarregados com jest.isolateModules
global.mockTravaFiscal = global.mockTravaFiscal || { fechado: false };
const estado = global.mockTravaFiscal;
class ErroMesFechado extends Error {
	constructor(m) { super(m); this.status = 409; }
}
const exigir = async (alvo, acao, criarErro = (m) => new ErroMesFechado(m)) => {
	if (estado.fechado) throw criarErro(`Mês fiscal fechado: 11/2026 (empresa 1). Para ${acao}, reabra o mês.`);
};
const motivos = async (codigos) => new Map(estado.fechado ? [].concat(codigos).map((c) => [Number(c), 'mês fiscal 11/2026 fechado']) : []);
module.exports = { estado, ErroMesFechado, exigirNovos: exigir, exigirNotas: exigir, exigirCtes: exigir, motivosNotas: motivos, motivosCtes: motivos };
