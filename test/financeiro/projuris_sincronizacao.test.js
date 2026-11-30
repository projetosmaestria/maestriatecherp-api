/*
 * ProJuris: sincronizações (services/financeiro/projuris/sincronizacao.js), sem banco e
 * sem rede externa: o banco é o falso de test/financeiro/banco_falso.js e o ProJuris é o simulador local
 * (demo/projuris_simulado.js, em 127.0.0.1). Nunca chama o ProJuris de verdade.
 * Rodar: npx jest test/financeiro/projuris_sincronizacao.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	multiEmpresa: () => false, prefixo: () => 'teste', banco: (s) => `teste_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
// Conexão principal do cliente HTTP (token gravado na integracao_projuris) e da trava da fila
jest.mock('../../databases/sq_principal', () => {
	const tokens = {};
	return {
		__tokens: tokens,
		transaction: jest.fn(async () => ({ commit: async () => {} })),
		query: jest.fn(async (sql, opcoes = {}) => {
			const r = opcoes.replacements || {};
			if (/GET_LOCK/.test(sql)) return [{ ok: 1 }];
			if (/SELECT ACCESS_TOKEN/.test(sql)) return tokens[r.id] ? [{ token: tokens[r.id], valido: 1 }] : [];
			if (/UPDATE .*integracao_projuris/s.test(sql)) { tokens[r.id] = r.token; return [[], 1]; }
			return [];
		}),
	};
});


const b = require('../../services/financeiro/baixa/banco');
const auditoria = require('../../utils/auditoria');
const sinc = require('../../services/financeiro/projuris/sincronizacao');
const simulador = require('../../demo/projuris_simulado');

const falso = b.__falso;
let sim;
const conf = () => ({ id: 1, empresaId: 3, ativo: true, conta: 'c-sinc', clientId: simulador.CLIENT_ID, clientSecret: simulador.CLIENT_SECRET, usuario: simulador.USUARIO, senha: simulador.SENHA });

beforeAll(async () => {
	sim = simulador.criar({ hoje: new Date('2026-11-14T12:00:00Z') });
	const porta = await sim.ouvir(0);
	process.env.PROJURIS_URL_API = `http://127.0.0.1:${porta}`;
	process.env.PROJURIS_URL_AUTH = `http://127.0.0.1:${porta}/auth/token`;
});
afterAll(async () => { await sim.fechar(); });
beforeEach(() => { falso.limpar(); jest.clearAllMocks(); });

describe('clientes', () => {
	test('telefone no formato do SAX e pessoa jurídica pelo CNPJ', () => {
		expect(sinc.telefone('92 98499-3363')).toBe('(92)98499-3363');
		expect(sinc.telefone('21 3200-1000')).toBe('(21)03200-1000');
		expect(sinc.telefone('')).toBe('');
		const d = sinc.dadosDoCliente({ nomePessoa: 'Empresa Fictícia Ltda', razaoSocial: 'Empresa Fictícia Ltda', cpfCnpj: '12345678000190', telefone: '11 91111-2222 / 11 3333-4444',
			cep: '01001000', cidade: { valor: 'São Paulo' }, estado: { valor: 'SP' } });
		expect(d).toMatchObject({ fis_jur: 'J', cpf: '12.345.678/0001-90', celular: '(11)91111-2222', telefone_com: '(11)03333-4444', cep: '01001-000', estado: 'SP' });
	});

	test('pessoa com CPF de cliente já cadastrado e sem vínculo: liga em vez de duplicar (com auditoria)', async () => {
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, []);
		falso.quando(/FROM pub\.cad_clie WHERE REPLACE/, [{ codigo: 321, nome: 'Antigo', cpf: '123.456.789-09' }]);
		const r = await sinc.gravarCliente({ codigoPessoa: 5001, nomePessoa: 'Nome Novo', cpfCnpj: '12345678909' });
		expect(r).toEqual({ codigo: 321, acao: 'A' });
		expect(falso.gravados(/INSERT INTO pub\.cad_clie/)).toHaveLength(0);
		expect(falso.gravados(/UPDATE pub\.cad_clie SET/)[0].repl).toMatchObject({ id: 5001, nome: 'Nome Novo', codigo: 321, cpf: '123.456.789-09', fis_jur: 'F' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_clie', acao: 'A', registroId: 321 }));
	});

	test('cliente novo entra com o CPF/CNPJ do ProJuris (campo cpfCnpj, como no desktop)', async () => {
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, []);
		falso.quando(/FROM pub\.cad_clie WHERE REPLACE/, []);
		const r = await sinc.gravarCliente({ codigoPessoa: 5002, nomePessoa: 'Empresa Nova Ltda', cpfCnpj: '12345678000190' });
		expect(r.acao).toBe('I');
		expect(falso.gravados(/INSERT INTO pub\.cad_clie/)[0].repl).toMatchObject({ cpf: '12.345.678/0001-90', fis_jur: 'J' });
	});

	test('pessoa sem documento no ProJuris não apaga o CPF/CNPJ já gravado no SAX', async () => {
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, [{ codigo: 55, nome: 'Cliente', cpf: '123.456.789-09', projuris_id: 5003 }]);
		await sinc.gravarCliente({ codigoPessoa: 5003, nomePessoa: 'Cliente' });
		const [upd] = falso.gravados(/UPDATE pub\.cad_clie SET/);
		expect(upd.sql).toMatch(/CPF = IF\(:cpf = '', CPF, :cpf\)/);
		expect(upd.repl.cpf).toBe('');
		const depois = auditoria.registrar.mock.calls[0][1].depois;
		expect(depois.cpf).toBe('123.456.789-09');
	});
});

describe('títulos', () => {
	const receita = () => sim.db.receitas.find((r) => r.codigoReceitaDespesa === 900001);

	test('empresa do título = a do tipo de recebimento achado pelo tipo de pagamento + conta; sem empresa no tipo, a da integração', async () => {
		falso.quando(/FROM fin\.tip_rece tr JOIN fin\.ct_mvto cm/, [{ codigo: 4, filial: 2, tipo: 'BOLETO', conta: '71', ativo: 'S' }]);
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, [{ codigo: 77 }]);
		falso.quando(/FROM pub\.cad_vend WHERE PROJURIS_ID = :id/, [{ id: 9 }]);
		const json = receita();
		const m = await sinc.montarTitulo(conf(), json, json.pagamentoBoletoWs[0], {});
		expect(m.dados).toMatchObject({ filial: 2, cliente: 77, tipoRecebimento: 4, valor: 350, documento: 'PROC-2026-0001-1', vendedor: 9 });
		falso.limpar();
		falso.quando(/FROM fin\.tip_rece tr JOIN fin\.ct_mvto cm/, [{ codigo: 4, filial: 0, tipo: 'BOLETO', conta: '71', ativo: 'S' }]);
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, [{ codigo: 77 }]);
		falso.quando(/FROM pub\.cad_vend WHERE PROJURIS_ID = :id/, [{ id: 9 }]);
		expect((await sinc.montarTitulo(conf(), json, json.pagamentoBoletoWs[0], {})).dados.filial).toBe(3);
	});

	test('sem tipo de recebimento ligado: vai para a lista de títulos com erro com o motivo (não importa)', async () => {
		falso.quando(/FROM fin\.tip_rece tr JOIN fin\.ct_mvto cm/, []);
		const r = await sinc.importarReceita(conf(), 900001, {});
		expect(r).toMatchObject({ importados: 0, erros: 1 });
		const [erro] = falso.gravados(/INSERT INTO fin\.projuris_titulo_erro/);
		expect(erro.repl).toMatchObject({ projuris: 900001, empresa: 3 });
		expect(erro.repl.motivo).toMatch(/Tipo de recebimento não encontrado para o pagamento "BOLETO" na conta 71/);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb \(/)).toHaveLength(0);
	});

	test('parcela já ligada não é importada de novo; título com baixa na fila espera a fila', async () => {
		falso.quando(/FROM fin\.ct_receb_projuris p WHERE p\.PROJURIS_ID = :id/, [{ id: 1, titulo: 10, parcela: receita().pagamentoBoletoWs[0].codigoPagamento, sem_json: 0 }]);
		expect(await sinc.importarReceita(conf(), 900001, {})).toMatchObject({ importados: 0, ja: 1 });
		falso.quando(/FROM pri\.pendencias_integracao WHERE API = 'PROJURIS' AND OBJETO = 'CONTA_RECEBER' AND ID_OBJETO IN/, [{ qtd: 1 }]);
		expect(await sinc.importarReceita(conf(), 900001, {})).toMatchObject({ importados: 0, ja: 0 });
	});

	test('importa a parcela em aberto: título + vínculo na mesma transação e auditoria', async () => {
		falso.quando(/FROM fin\.tip_rece tr JOIN fin\.ct_mvto cm/, [{ codigo: 4, filial: 1, tipo: 'BOLETO', conta: '71', ativo: 'S' }]);
		falso.quando(/FROM pub\.cad_clie WHERE PROJURIS_ID = :id/, [{ codigo: 77 }]);
		falso.quando(/FROM pub\.cad_vend WHERE PROJURIS_ID = :id/, [{ id: 9 }]);
		const r = await sinc.importarReceita(conf(), 900001, {});
		expect(r).toMatchObject({ importados: 1, erros: 0 });
		const [tit] = falso.gravados(/INSERT INTO fin\.ct_receb \(/);
		expect(tit.sql).not.toMatch(/VALOR_PAGO|DATA_PGTO|COD_CAIXA/);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb_projuris/)[0].repl).toMatchObject({ id: 900001 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_receb', acao: 'I' }));
	});
});
