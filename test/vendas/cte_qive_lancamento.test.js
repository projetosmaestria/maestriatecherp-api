/*
 * "Faturar selecionados" da Qive (services/vendas/cte_qive/lancamento e notas_qive entrada), sem banco: os CT-e da Qive
 * seguem o lançamento de frete de Documentos recebidos e a NF-e abre na nota de entrada.
 * Rodar: npx jest test/vendas/cte_qive_lancamento
 */
jest.mock('../../services/financeiro/baixa/banco', () => { class ErroBaixa extends Error { constructor(s, m) { super(m); this.status = s; } } return { ErroBaixa, PRI: () => 'pri', consultar: jest.fn(async () => []) }; });
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (_r, f) => f === 1) }));
jest.mock('../../services/compra/documento_recebido/cte', () => ({ LIMITE: 50, conferir: jest.fn(async (r, c, f) => f(r, c)), lancar: jest.fn() }));
jest.mock('../../services/compra/documento_recebido/vinculo', () => ({ motivoDaChave: jest.fn(async () => '') }));
jest.mock('../../services/vendas/cte_qive/consulta', () => ({ opcoes: async () => ({ empresas: [{ codigo: 1, texto: '01 - DEMO' }] }), xml: jest.fn(), atualizarNoSax: jest.fn() }));

const cte = require('../../services/compra/documento_recebido/cte');
const vinculo = require('../../services/compra/documento_recebido/vinculo');
const consulta = require('../../services/vendas/cte_qive/consulta');
const { conferir, lancar } = require('../../services/vendas/cte_qive/lancamento');

const CHAVE = '41261244556677000188570010000005001123456780';
const xml = (cStat = '100') => `<cteProc><CTe><infCte Id="CTe${CHAVE}"><ide><nCT>500</nCT><dhEmi>2026-12-10T10:00:00-03:00</dhEmi></ide><emit><CNPJ>44556677000188</CNPJ><xNome>Rota</xNome></emit><vPrest><vTPrest>160.40</vTPrest></vPrest></infCte></CTe><protCTe><infProt><nProt>1</nProt><cStat>${cStat}</cStat></infProt></protCTe></cteProc>`;
const corpo = { ids: [CHAVE, CHAVE], consulta: { empresa: '1', tipo: 'tomador' } };

beforeEach(() => { jest.clearAllMocks(); consulta.xml.mockResolvedValue({ chave: CHAVE, xml: xml() }); });

test('o CT-e vai para o lançamento com a chave como id, uma vez só', async () => {
	const docs = await conferir({}, corpo);
	expect(docs).toHaveLength(1);
	expect(docs[0]).toMatchObject({ id: CHAVE, chave: CHAVE, tipo: 'CTE', externo: true, motivo: '', empresa: 1, empresa_nome: '01 - DEMO', numero: 500, emitente: 'Rota', emissao: '2026-12-10', valor: 160.4 });
	expect(consulta.xml).toHaveBeenCalledWith(expect.objectContaining({ empresa: 1, tipo: 'tomador', chave: CHAVE }));
});

test('empresa não liberada: 403; nada selecionado e mais de 50: 422', async () => {
	await expect(conferir({}, { ...corpo, consulta: { empresa: 2 } })).rejects.toMatchObject({ status: 403 });
	await expect(conferir({}, { ...corpo, ids: ['123'] })).rejects.toMatchObject({ status: 422 });
	await expect(conferir({}, { ...corpo, ids: Array.from({ length: 51 }, (_, i) => String(i).padStart(4, '0').padStart(44, '1')) })).rejects.toMatchObject({ status: 422 });
	expect(consulta.xml).not.toHaveBeenCalled();
});

test('não autorizado ou com desacordo manifestado fica de fora com o motivo', async () => {
	consulta.xml.mockResolvedValue({ chave: CHAVE, xml: xml('101') });
	expect((await conferir({}, corpo))[0].motivo).toMatch(/não está autorizado/);
	consulta.xml.mockResolvedValue({ chave: CHAVE, xml: xml() });
	vinculo.motivoDaChave.mockResolvedValueOnce('O CT-e foi manifestado como prestação do serviço em desacordo.');
	expect((await conferir({}, corpo))[0].motivo).toMatch(/desacordo/);
});

test('depois de lançar, a lista guardada recebe a nota só dos gravados', async () => {
	cte.lancar.mockResolvedValue({ lancados: 1, resultados: [{ id: 'a', ok: true }, { id: 'b', ok: false }] });
	await lancar({}, corpo);
	expect(consulta.atualizarNoSax).toHaveBeenCalledWith(['a']);
});
