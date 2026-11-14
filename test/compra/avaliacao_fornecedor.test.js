/*
 * Avaliação de fornecedores (IQF): regras puras (services/compras/avaliacao_fornecedor/regras.js) e a validação da
 * parametrização (controllers/compra/avaliacao_fornecedor_parametros.js), sem banco. Decisões de 13/11/2026.
 * Rodar: npx jest test/compra/avaliacao_fornecedor
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));

const regras = require('../../services/compras/avaliacao_fornecedor/regras');
const param = require('../../controllers/compra/avaliacao_fornecedor_parametros');

const FAIXAS = {
	otd: [{ limite: 98, nota: 100 }, { limite: 95, nota: 80 }, { limite: 90, nota: 60 }, { limite: 0, nota: 30 }],
	otif: [{ limite: 98, nota: 100 }, { limite: 95, nota: 80 }, { limite: 90, nota: 60 }, { limite: 0, nota: 30 }],
	aceitacao: [{ limite: 99.5, nota: 100 }, { limite: 98, nota: 80 }, { limite: 95, nota: 60 }, { limite: 0, nota: 30 }],
	divergencia: [{ limite: 98, nota: 100 }, { limite: 95, nota: 80 }, { limite: 90, nota: 60 }, { limite: 0, nota: 30 }],
	preco: [{ limite: 95, nota: 100 }, { limite: 100, nota: 90 }, { limite: 105, nota: 70 }, { limite: 110, nota: 50 }, { limite: 999999, nota: 30 }],
	classe: [{ limite: 85, rotulo: 'A' }, { limite: 70, rotulo: 'B' }, { limite: 50, rotulo: 'C' }, { limite: 0, rotulo: 'D' }],
	penalidade: [{ limite: 5, rotulo: 'AVARIA' }, { limite: 10, rotulo: 'MEDIA' }, { limite: 20, rotulo: 'GRAVE' }],
};
const PESOS = { qualidade: 20, prazo: 30, preco: 35, atendimento: 10, conformidade: 5 };
const cfg = (extra = {}) => ({ pesos: PESOS, faixas: FAIXAS, tolerancia: 0, pesoRecentes: 2, minimo: 5, referencia: '2026-11-13', ...extra });
const item = (o = {}) => ({
	data_prevista: '2026-10-01', data_entrega: '2026-10-01', dias_atraso: 0, atraso_empresa: 'N', completo: 'S', qtd_recebida: 100,
	qtd_rejeitada: 0, itens_divergentes: 0, fora_pedido: 0, avarias: 0, valor: 1000, nota_preco: 90, preco_relativo: 98, ...o,
});

test('faixas: maior é melhor (OTD) e menor é melhor (preço); classe pelo IQF', () => {
	expect(regras.notaPorFaixa(99, FAIXAS.otd)).toBe(100);
	expect(regras.notaPorFaixa(96, FAIXAS.otd)).toBe(80);
	expect(regras.notaPorFaixa(10, FAIXAS.otd)).toBe(30);
	expect(regras.notaPorFaixa(null, FAIXAS.otd)).toBeNull();
	expect(regras.notaPreco(94, FAIXAS.preco)).toBe(100);
	expect(regras.notaPreco(103, FAIXAS.preco)).toBe(70);
	expect(regras.notaPreco(150, FAIXAS.preco)).toBe(30);
	expect(regras.classeDo(85, FAIXAS.classe)).toBe('A');
	expect(regras.classeDo(69.99, FAIXAS.classe)).toBe('C');
	expect(regras.notaManual(5)).toBe(100);
	expect(regras.notaManual(1)).toBe(0);
});

test('fornecedor perfeito com 5 recebimentos: classe A; atendimento sem nota sai do cálculo e o peso se redistribui', () => {
	const r = regras.calcular({ itens: Array.from({ length: 5 }, () => item({ nota_preco: 100 })), cfg: cfg() });
	expect(r.situacao).toBe('D');
	expect(r.notas).toMatchObject({ qualidade: 100, prazo: 100, preco: 100, atendimento: null, conformidade: 100 });
	expect(r.iqf).toBe(100);
	expect(r.classe).toBe('A');
	const atend = r.detalhe.criterios.find((c) => c.criterio === 'atendimento');
	expect(atend).toMatchObject({ sem_dados: true, peso_efetivo: 0 });
	expect(r.detalhe.criterios.find((c) => c.criterio === 'preco').peso_efetivo).toBeCloseTo(38.89, 2);
});

test('abaixo do mínimo fica em observação (sem classe); fraude derruba para D mesmo assim', () => {
	const poucos = regras.calcular({ itens: [item(), item()], cfg: cfg() });
	expect(poucos.situacao).toBe('O');
	expect(poucos.classe).toBe('');
	expect(poucos.iqf).not.toBeNull();
	const fraude = regras.calcular({ itens: [item()], ocorrencias: [{ tipo: 'FRAUDE' }], cfg: cfg() });
	expect(fraude.classe).toBe('D');
	expect(fraude.eliminatorio).toBe('Fraude');
	const gravissima = regras.calcular({ itens: Array(5).fill(item()), ocorrencias: [{ tipo: 'NAO_CONFORMIDADE', gravidade: 'GRAVISSIMA' }], cfg: cfg() });
	expect(gravissima.classe).toBe('D');
});

test('prazo: tolerância, atraso causado pela empresa não penaliza e sem previsão não conta', () => {
	const itens = [item({ dias_atraso: 2 }), item({ dias_atraso: 5, atraso_empresa: 'S' }), item({ data_prevista: null, dias_atraso: 0 }), item()];
	const r = regras.calcular({ itens, cfg: cfg() });
	// 3 com previsão: um atrasado (2 dias), um justificado, um no prazo → 2/3 (os de setembro/outubro pesam 2 por serem recentes)
	expect(r.otd).toBeCloseTo(66.67, 1);
	expect(r.atraso_medio).toBe(2);
	expect(r.detalhe.recebimentos_com_previsao).toBe(3);
	const comTolerancia = regras.calcular({ itens, cfg: cfg({ tolerancia: 2 }) });
	expect(comTolerancia.otd).toBe(100);
});

test('recebimentos recentes pesam mais', () => {
	const itens = [item({ data_entrega: '2026-01-10', dias_atraso: 3 }), item({ data_entrega: '2026-10-10' })];
	const r = regras.calcular({ itens, cfg: cfg({ pesoRecentes: 3 }) });
	expect(r.otd).toBe(75); // 3 / (3 + 1)
});

test('qualidade: aceitação menos penalidades; conformidade junta divergência e nota manual', () => {
	const itens = Array.from({ length: 5 }, (_, i) => item({ qtd_rejeitada: i === 0 ? 3 : 0, avarias: i === 1 ? 2 : 0, itens_divergentes: i === 2 ? 1 : 0 }));
	const r = regras.calcular({ itens, notas: [{ tipo: 'C', nota: 5 }, { tipo: 'A', nota: 4 }], ocorrencias: [{ tipo: 'NAO_CONFORMIDADE', gravidade: 'MEDIA' }], cfg: cfg() });
	expect(r.aceitacao).toBeCloseTo(99.4, 1);
	expect(r.notas.qualidade).toBe(80 - 2 * 5 - 10);
	expect(r.notas.atendimento).toBe(75);
	expect(r.detalhe.indicadores.sem_divergencia).toBe(80);
	expect(r.notas.conformidade).toBe((30 + 100) / 2);
});

test('geral pondera as categorias pelos recebimentos; nota da cotação mostra a conta', () => {
	const g = regras.combinar([
		{ categoria_id: 1, nome: 'A', recebimentos: 3, iqf: 90, otd: 100, notas: { qualidade: 90 }, eliminatorio: '' },
		{ categoria_id: 2, nome: 'B', recebimentos: 1, iqf: 50, otd: 0, notas: { qualidade: 50 }, eliminatorio: '' },
	], { minimo: 4, faixas: FAIXAS });
	expect(g.iqf).toBe(80);
	expect(g.classe).toBe('B');
	expect(regras.notaCotacao({ preco: 110, menorPreco: 100, iqf: 90, pesoPreco: 60 })).toEqual({ nota: 90.55, nota_preco: 90.91, iqf: 90, peso_preco: 60, peso_iqf: 40 });
	expect(regras.notaCotacao({ preco: 100, menorPreco: 100, iqf: null })).toMatchObject({ nota: 100, peso_preco: 100 });
});

test('parametrização: pesos somam 100, nome único, uma padrão, grupo em uma categoria; faixas e classes', () => {
	const c = (o) => param.normalizarCategoria({ nome: 'X', pesos: PESOS, ativo: 'S', ...o });
	expect(param.conferirCategorias([c({ padrao: 'S' })])).toEqual([]);
	const problemas = param.conferirCategorias([
		c({ nome: 'Insumo', pesos: { ...PESOS, preco: 30 }, grupos_produto: [3] }),
		c({ nome: 'insumo', grupos_produto: [3] }),
	]).join(' ');
	expect(problemas).toMatch(/soma dos pesos deve ser 100 \(está 95\)/);
	expect(problemas).toMatch(/já existe outra categoria com esse nome/);
	expect(problemas).toMatch(/grupo de produto 3 está em duas categorias/);
	expect(problemas).toMatch(/uma \(e só uma\) categoria ativa como padrão/);
	expect(param.conferirFaixas({ ...FAIXAS })).toEqual([]);
	expect(param.conferirFaixas({ ...FAIXAS, classe: [{ limite: 50, rotulo: 'A' }, { limite: 70, rotulo: 'B' }, { limite: 40, rotulo: 'C' }, { limite: 0, rotulo: 'D' }] }).join(' '))
		.toMatch(/deve diminuir de A para D/);
	expect(param.conferirFaixas({ ...FAIXAS, otd: [] }).join(' ')).toMatch(/OTD %\): informe ao menos uma faixa/);
});
