// Parâmetros de empresa que a web já lia e só o desktop alterava (docs/empresas_sped_qive)
const { ASSUNTOS, todos } = require('../../utils/parametros_catalogo');
const { validar, normalizar, paraLog, paraBinario } = require('../../controllers/parametro/parametros_sistema')._teste;

const cat = todos('empresa');

test('cada parâmetro está no assunto da tela que o usa', () => {
	expect(Object.keys(ASSUNTOS.sped_fiscal.empresa)).toEqual(expect.arrayContaining(['SPED_SOMAR_ICMSST_AOPRODUTO', 'SPED_TRANSPORTADORA', 'SPED_E116', 'SPED_PERFIL_EMPRESA']));
	expect(Object.keys(ASSUNTOS.sucata.empresa)).toEqual(['PRAZO_VENCIMENTO_SUCATA', 'GERAR_FINANCEIRO_SUCATA']);
	expect(Object.keys(ASSUNTOS.imobiliaria.empresa)).toEqual(['ID_REPRESENTANTE', 'DIMOB_COD_MUNICIPIO']);
	expect(Object.keys(ASSUNTOS.vendas.empresa)).toEqual(expect.arrayContaining(['STATUS_PEDIDO_ORCAMENTO_PEDIDO', 'MENS_TEC']));
});
test('validação dos valores', () => {
	expect(validar(cat, { SPED_TRANSPORTADORA: 's', DIMOB_COD_MUNICIPIO: '7691', ID_REPRESENTANTE: '', PRAZO_VENCIMENTO_SUCATA: '30' }))
		.toEqual({ valores: { SPED_TRANSPORTADORA: 'S', DIMOB_COD_MUNICIPIO: 7691, ID_REPRESENTANTE: null, PRAZO_VENCIMENTO_SUCATA: 30 }, problemas: [] });
	expect(validar(cat, { DIMOB_COD_MUNICIPIO: 4115200, SPED_SOMAR_ICMSST_AOPRODUTO: 'X' }).problemas).toHaveLength(2);
});
test('mensagem da ordem de serviço: lê latin1 e UTF-8, grava no formato do desktop', () => {
	const texto = 'Garantia de 90 dias na manutenção';
	expect(paraBinario(texto).equals(Buffer.from(texto, 'latin1'))).toBe(true);
	expect(paraBinario('A – “b” … ✓').toString('latin1')).toBe('A - "b" ... ?');
	for (const f of ['latin1', 'utf8']) {
		expect(normalizar({ MENS_TEC: cat.MENS_TEC }, { MENS_TEC: Buffer.from(texto, f) })).toEqual({ MENS_TEC: texto });
		expect(paraLog({ MENS_TEC: cat.MENS_TEC }, { MENS_TEC: Buffer.from(texto, f) })).toEqual({ MENS_TEC: texto });
	}
});
