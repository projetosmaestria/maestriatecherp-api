/*
 * Simulação das regras do CT-e: o cálculo é o do cadastro de CT-e, com as regras atuais e com as novas. Sem banco: as
 * tabelas de regra são simuladas, e "gravar" troca o conteúdo delas dentro da transação.
 * Rodar: npx jest test/geral/regra_alteracao_cte
 */
process.env.SECRET = process.env.SECRET || 'segredo-de-teste';
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa, PUB: () => 'publico', PRI: () => 'principal', FIN: () => 'financeiro', r2: (v) => Math.round((Number(v) || 0) * 100) / 100, consultar: jest.fn(), executar: jest.fn(), emTransacao: jest.fn() };
});

const b = require('../../services/financeiro/baixa/banco');
const { definicao } = require('../../services/geral/regra_alteracao/impostos');
const { simular } = require('../../services/geral/regra_alteracao/simulacao');

const supervisor = { userId: 1, headers: {}, supervisor: 'S' };
const ICMS = { ID: 1, EMPRESA_ID: 0, CST: '00', ALIQUOTA_ICMS: 12, INCIDENCIA_ICMS: 100, REDUCAO_BASE_ICMS: 0, DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE', DESCRICAO: 'REGRA', origem: ['PR'], destino: ['PR', 'SC'] };
const PIS = { ID: 1, EMPRESA_EMITENTE_ID: 0, ALIQUOTA_PIS: 0.65, ALIQUOTA_COFINS: 3, destino: ['PR', 'SC'] };
const cte = (codigo, uf_fim = 'PR', total = 1000) => ({ codigo, numero: 500 + codigo, filial: 1, data: '2026-12-20', transacao: 57, nome: 'TOMADOR', total, destinatario: 9, uf_inicio: 'PR', uf_fim });

let icms; let pis; let ctes;
beforeEach(() => {
	icms = [ICMS]; pis = [PIS]; ctes = [cte(2, 'SC'), cte(1)];
	b.executar.mockReset();
	b.emTransacao.mockImplementation((_, fn) => fn('tr'));
	b.consultar.mockReset().mockImplementation(async (sql) => {
		const ufs = (regras, lado) => regras.flatMap((r) => r[lado].map((uf) => ({ regra: r.ID, uf })));
		if (/information_schema/.test(sql)) return [{ nome: 't', motor: 'InnoDB' }];
		if (/FROM principal\.cad_cte/.test(sql)) return ctes;
		if (/FROM principal\.empresas/.test(sql)) return [{ REGIME_TRIBUT: 'N', ATIV_EMPR: 'P' }];
		if (/FROM principal\.regra_icms_cte_uf_origem/.test(sql)) return ufs(icms, 'origem');
		if (/FROM principal\.regra_icms_cte_uf_destino/.test(sql)) return ufs(icms, 'destino');
		if (/FROM principal\.regra_icms_cte /.test(sql)) return icms.map((r) => ({ ...r }));
		if (/FROM principal\.regra_pis_cofins_cte_uf_destino/.test(sql)) return ufs(pis, 'destino');
		if (/FROM principal\.regra_pis_cofins_cte /.test(sql)) return pis.map((r) => ({ ...r }));
		return [];
	});
});
/** Simula trocando a tabela de regras durante a "gravação", como faria o banco dentro da transação. */
async function simularCom(imposto, trocar, filtros = {}) {
	const d = definicao(imposto);
	jest.spyOn(d, 'normalizar').mockResolvedValue({ colunas: {} });
	jest.spyOn(d, 'bruta').mockResolvedValue({ colunas: {} });
	jest.spyOn(d, 'gravar').mockImplementation(async () => { trocar(); return { antes: null, depois: { codigo: 1 } }; });
	return simular(supervisor, d, 1, {}, filtros);
}

test('alíquota de ICMS maior: mostra a diferença por CT-e e na soma', async () => {
	const r = await simularCom('CTE_ICMS', () => { icms = [{ ...ICMS, ALIQUOTA_ICMS: 19 }]; });
	expect(r).toMatchObject({ documento: 'CTE', notas: 2, mudaram: 2, so_dados: 0, nao_calculadas: 0 });
	expect(r.totais).toContainEqual({ imposto: 'icms', rotulo: 'ICMS', antes: 240, depois: 380, diferenca: 140 });
	expect(r.totais).toContainEqual({ imposto: 'total', rotulo: 'Total do CT-e', antes: 2000, depois: 2000, diferenca: 0 });
	expect(r.lista[0]).toMatchObject({ numero: 502, sem_regra: [], diferencas: [{ imposto: 'icms', antes: 120, depois: 190, diferenca: 70 }] });
	expect(b.executar).not.toHaveBeenCalled();
});
test('regra que deixa de servir: o CT-e fica sem regra, e não com o valor gravado nele', async () => {
	const r = await simularCom('CTE_ICMS', () => { icms = [{ ...ICMS, destino: ['PR'] }]; });
	expect(r).toMatchObject({ mudaram: 1 });
	expect(r.lista).toHaveLength(1);
	expect(r.lista[0]).toMatchObject({ codigo: 2, sem_regra: ['ICMS'], diferencas: [{ imposto: 'icms', antes: 120, depois: 0 }] });
});
test('só o CST muda, sem valor: conta como mudança de dados', async () => {
	icms = [{ ...ICMS, CST: '40' }];
	const r = await simularCom('CTE_ICMS', () => { icms = [{ ...ICMS, CST: '41' }]; });
	expect(r).toMatchObject({ mudaram: 2, so_dados: 2 });
});
test('outra regra com os mesmos dados não muda nada', async () => {
	expect(await simularCom('CTE_ICMS', () => { icms = [{ ...ICMS, ID: 8, DESCRICAO: 'OUTRA' }]; })).toMatchObject({ notas: 2, mudaram: 0, lista: [] });
});
test('PIS/COFINS: muda os dois impostos e não mexe no ICMS', async () => {
	const r = await simularCom('CTE_PIS_COFINS', () => { pis = [{ ...PIS, ALIQUOTA_PIS: 1.65, ALIQUOTA_COFINS: 7.6 }]; });
	expect(r.lista[1].diferencas.map((x) => [x.imposto, x.antes, x.depois])).toEqual([['pis', 6.5, 16.5], ['cofins', 30, 76]]);
});
test('período, transação e empresa filtram os CT-e', async () => {
	await simularCom('CTE_ICMS', () => {}, { inicio: '2026-12-01', fim: '2026-12-31', transacao: 57, filial: 1 });
	const [sql, p] = b.consultar.mock.calls.find((c) => /cad_cte/.test(c[0]));
	for (const x of [':inicio', ':fim', ':transacao', ':filial']) expect(sql).toContain(x);
	expect(p).toMatchObject({ inicio: '2026-12-01', fim: '2026-12-31', transacao: 57, filial: 1 });
});
