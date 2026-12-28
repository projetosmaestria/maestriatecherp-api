/*
 * Planilhas de emplacamento (Tagliari): leitura das colunas e das linhas da planilha, acompanhamento, conferência da
 * importação e visão do vendedor pela sub-região.
 * Rodar: npx jest test/geral/tagliari_planilha.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, m, d) { super(m); this.status = status; this.detalhes = d; } }
	return {
		PRI: () => '`t_principal`', PUB: () => '`t_publico`', ErroBaixa, consultar: jest.fn(), executar: jest.fn(async () => 1),
		emTransacao: (t, rotina) => rotina({}),
	};
});
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'` }));

const b = require('../../services/financeiro/baixa/banco');
const regras = require('../../services/geral/tagliari_planilha/regras');
const importacao = require('../../services/geral/tagliari_planilha/importacao');
const consulta = require('../../services/geral/tagliari_planilha/consulta');
const gravacao = require('../../services/geral/tagliari_planilha/gravacao');

const MODELO = ['Codigo Municipio', 'Mês', 'Região', 'UF', 'Municipio', 'SubRegião', 'Fabricante', 'Produto', 'Família', 'Tipo Veículo', 'Chassi', 'Placa', 'Quantidade', 'Distribuidor', 'Modelo',
	'Documento', 'Motivos Vendas Perdidas', 'Proprietário', 'Atividade', 'Endereço', 'Bairro', 'Cidade', 'Estado', 'CEP', 'TEL-1', 'TEL-2', 'TEL-3', 'E-MAIL-1', 'E-MAIL-2'];
const linha = (campos) => MODELO.map((t) => campos[t] ?? '');

beforeEach(() => { b.consultar.mockReset(); b.executar.mockClear(); });

describe('Colunas da planilha', () => {
	test('reconhece todas as colunas do modelo; a desconhecida fica de fora', () => {
		const r = regras.mapearCabecalho([...MODELO, 'PJ/PF']);
		expect(r.faltam).toEqual([]);
		expect(r.ignoradas).toEqual(['PJ/PF']);
		expect(Object.keys(r.mapa)).toHaveLength(29);
	});
	test('título com outra grafia e sem chassi', () => {
		const r = regras.mapearCabecalho([' MES ', 'e-mail 1', 'tel 1']);
		expect(r.mapa).toEqual({ mes_emplacamentos: 0, email_1: 1, tel_1: 2 });
		expect(r.faltam).toEqual(['Chassi']);
	});
});

describe('Valores da linha', () => {
	test.each([['45444', '2024-06-01'], ['45444.5', '2024-06-01'], ['2024-06-15', '2024-06-01'], ['15/06/2024', '2024-06-01'], ['06/2024', '2024-06-01'], ['jun/24', '2024-06-01'], ['Junho 2024', '2024-06-01'], ['13/2024', ''], ['abc', ''], ['', '']])('mês %s', (v, esperado) => {
		expect(regras.mesDe(v)).toBe(esperado);
	});
	test.each([['86700000', '86700-000'], ['1310100', '01310-100'], ['86.700-000', '86700-000'], ['123', ''], ['', '']])('CEP %s', (v, esperado) => {
		expect(regras.cepDe(v)).toBe(esperado);
	});
	test('linha sem chassi e sem mês tem os dois problemas', () => {
		const { mapa } = regras.mapearCabecalho(MODELO);
		expect(regras.lerLinha(linha({ Produto: 'Basculante' }), mapa, 2).problemas).toHaveLength(2);
	});
	test('chassi em maiúsculas, quantidade 1 e texto longo cortado com aviso', () => {
		const { mapa } = regras.mapearCabecalho(MODELO);
		const r = regras.lerLinha(linha({ Chassi: '9bw zzz1', 'Mês': '06/2024', Modelo: 'x'.repeat(60) }), mapa, 2);
		expect(r.dados.chassi).toBe('9BWZZZ1');
		expect(r.dados.quant).toBe(1);
		expect(r.dados.marca_modelo).toHaveLength(50);
		expect(r.avisos).toHaveLength(1);
	});
});

describe('Acompanhamento', () => {
	test('venda perdida exige o motivo', () => {
		expect(() => regras.normalizarAcompanhamento({ situacao: 2 })).toThrow('motivo');
		expect(regras.normalizarAcompanhamento({ situacao: 2, motivo: 'preco' })).toEqual({ situacao: 2, motivo_vendas_perdidas: 'Preço' });
	});
	test('voltar para pendente limpa o motivo gravado', () => {
		expect(regras.normalizarAcompanhamento({ situacao: 0 }, { situacao: 2, motivo_vendas_perdidas: 'Preço' })).toEqual({ situacao: 0, motivo_vendas_perdidas: null });
	});
	test('só observações não mexe na situação nem exige o motivo', () => {
		expect(regras.normalizarAcompanhamento({ observacoes: ' ligar ' }, { situacao: 2 })).toEqual({ observacoes: 'ligar' });
	});
	test('corpo vazio e situação desconhecida: 422', () => {
		expect(() => regras.normalizarAcompanhamento({})).toThrow('Nada');
		expect(() => regras.normalizarAcompanhamento({ situacao: 9 })).toThrow('situação');
	});
	test('chassi que o usuário não vê: 404 e nada é gravado', async () => {
		b.consultar.mockResolvedValue([]);
		await expect(gravacao.alterar(['A1'], { situacao: 1 }, { id: 1, total: true })).rejects.toMatchObject({ status: 404 });
		expect(b.executar).not.toHaveBeenCalled();
	});
});

describe('Importação', () => {
	const banco = (sql) => {
		if (/FROM `t_principal`\.tagliari_planilha/.test(sql)) return [{ chassi: 'EXISTE1' }];
		if (/subregiao_cidades/.test(sql)) return [{ ibge: 10, sub: 1 }, { ibge: 20, sub: 1 }, { ibge: 20, sub: 2 }];
		if (/subgrupos/.test(sql)) return [{ codigo: 7, descricao: 'Basculante' }];
		if (/cad_clie/.test(sql)) return /c\.CPF IN/.test(sql) ? [{ doc: '11.222.333/0001-81', nome: 'X', sub: 2 }] : [];
		return [{ codigo: 1, nome: 'Norte' }, { codigo: 2, nome: 'Sul' }];
	};
	const linhas = [
		linha({ Chassi: 'NOVO1', 'Mês': '06/2024', Produto: 'BASCULANTE', 'Codigo Municipio': '10' }),
		linha({ Chassi: 'NOVO2', 'Mês': '06/2024', Produto: 'Sider', 'Codigo Municipio': '20' }),
		linha({ Chassi: 'NOVO3', 'Mês': '06/2024', Documento: '11222333000181', 'Codigo Municipio': '10' }),
		linha({ Chassi: 'EXISTE1', 'Mês': '06/2024' }), linha({ Chassi: 'novo1', 'Mês': '06/2024' }), linha({ 'Mês': '06/2024' }),
	];
	test('classifica as linhas e acha a sub-região (cliente antes da cidade; cidade de duas sub-regiões não vale)', async () => {
		b.consultar.mockImplementation(async (sql) => banco(sql));
		const r = await importacao.conferir({ cabecalho: MODELO, linhas });
		expect(r.lidas.map((l) => l.resultado)).toEqual(['novo', 'novo', 'novo', 'existe', 'erro', 'erro']);
		expect(r.lidas.slice(0, 3).map((l) => l.dados.subregiao_id)).toEqual([1, null, 2]);
		expect(r.lidas[0].dados.subgrupo_id).toBe(7);
		expect(r.produtos_sem_subgrupo).toEqual([{ produto: 'Sider', quantidade: 1 }]);
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('grava só as novas', async () => {
		b.consultar.mockImplementation(async (sql) => banco(sql));
		b.executar.mockResolvedValueOnce(3);
		const r = await importacao.importar({ cabecalho: MODELO, linhas });
		expect(r.gravados).toBe(3);
		const [sql, repl] = b.executar.mock.calls[0];
		expect(sql).toContain('INSERT IGNORE');
		expect([repl.chassi_0, repl.chassi_1, repl.chassi_2, repl.chassi_3]).toEqual(['NOVO1', 'NOVO2', 'NOVO3', undefined]);
	});
	test('planilha sem a coluna do chassi: 422', async () => {
		await expect(importacao.conferir({ cabecalho: ['Mês'], linhas: [['06/2024']] })).rejects.toMatchObject({ status: 422 });
	});
});

describe('Visão do vendedor', () => {
	test('supervisor vê tudo; vendedor, as suas sub-regiões e as cidades delas; sem código, nada', () => {
		expect(consulta.visiveis({ id: 5, total: true })).toBe('TRUE');
		const sql = consulta.visiveis({ id: 5, total: false });
		expect(sql).toContain('s.VENDEDOR_ID = 5');
		expect(sql).toContain('COALESCE(t.subregiao_id, 0) = 0 AND t.codigo_municipio IN');
		expect(consulta.visiveis({ id: '1 OR 1=1', total: false })).toContain('VENDEDOR_ID = 1)');
		expect(consulta.visiveis({ id: undefined, total: false })).toBe('FALSE');
	});
	test('a listagem sempre leva o limite do usuário', async () => {
		b.consultar.mockResolvedValue([{ total: 0, vendidos: 0, perdidos: 0 }]);
		await consulta.listar({ somente_total: '1', subregiao: '9' }, { id: 5, total: false });
		expect(b.consultar.mock.calls[0][0]).toContain('VENDEDOR_ID = 5');
	});
});
