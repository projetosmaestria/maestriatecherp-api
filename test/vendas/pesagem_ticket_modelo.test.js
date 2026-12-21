/*
 * Modelo do ticket da Pesagem impresso pelo SAX Web (chamado 52517): parâmetros da empresa do assunto "Vendas: pesagem
 * (balança)" (utils/parametros_catalogo.js), o tipo 'campos_ordem' na tela Empresas > Parâmetros da empresa
 * (controllers/parametro/parametros_sistema.js) e o modelo lido pela tela da pesagem (GET /pesagem/ticket).
 * Sem banco. Rodar: npx jest test/vendas/pesagem_ticket_modelo
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false, porEmpresa: (f) => { const v = f(); return () => v; }, atual: () => ({}) }));

const { todos, PESAGEM_TICKET_CAMPOS, PESAGEM_TICKET_PADRAO } = require('../../utils/parametros_catalogo');
const { _teste: t } = require('../../controllers/parametro/parametros_sistema');

const cat = todos('empresa');

describe('catálogo', () => {
	test('os três parâmetros do ticket, por empresa e só do MaestriaTech', () => {
		expect(cat.pesagem_ticket_campos).toMatchObject({ tipo: 'campos_ordem', padrao: '', tabela: 'empresa_parametros', rotulo: 'Campos do ticket da pesagem' });
		expect(cat.pesagem_ticket_logo).toMatchObject({ tipo: 'sn', padrao: 'S', tabela: 'empresa_parametros' });
		expect(cat.pesagem_ticket_titulo).toMatchObject({ tipo: 'texto', max: 60, tabela: 'empresa_parametros' });
	});
	test('o padrão tem nota e fornecedor e deixa de fora a nota fiscal do sistema e o valor do ticket', () => {
		expect(PESAGEM_TICKET_PADRAO).toEqual(expect.arrayContaining(['nota', 'fornecedor', 'placa', 'peso_liquido']));
		expect(PESAGEM_TICKET_PADRAO).not.toContain('numero_nf');
		expect(PESAGEM_TICKET_PADRAO).not.toContain('valor_ticket');
		expect(PESAGEM_TICKET_PADRAO.every((k) => PESAGEM_TICKET_CAMPOS[k])).toBe(true);
	});
});

describe('tipo campos_ordem', () => {
	const def = cat.pesagem_ticket_campos;
	test('grava os campos na ordem escolhida', () => {
		expect(t.validar(cat, { pesagem_ticket_campos: 'placa, motorista,nota,peso_liquido' })).toEqual({ valores: { pesagem_ticket_campos: 'placa,motorista,nota,peso_liquido' }, problemas: [] });
		expect(t.validar(cat, { pesagem_ticket_campos: ['fornecedor', 'placa'] }).valores.pesagem_ticket_campos).toBe('fornecedor,placa');
	});
	test('vazio volta ao padrão', () => {
		expect(t.validar(cat, { pesagem_ticket_campos: '' })).toEqual({ valores: { pesagem_ticket_campos: '' }, problemas: [] });
		expect(t.legivel(def, '')).toBe('Padrão');
	});
	test('campo fora da lista ou repetido é recusado', () => {
		expect(t.validar(cat, { pesagem_ticket_campos: 'placa,senha' }).problemas).toEqual(['Campos do ticket da pesagem: escolha os campos da lista, sem repetir']);
		expect(t.validar(cat, { pesagem_ticket_campos: 'placa,placa' }).problemas).toHaveLength(1);
	});
	test('log com os nomes dos campos e leitura sem os desconhecidos', () => {
		expect(t.legivel(def, 'placa,nota')).toBe('Placa, Nota (digitada na pesagem)');
		expect(t.normalizar({ pesagem_ticket_campos: def }, { pesagem_ticket_campos: 'nota,xpto,placa' })).toEqual({ pesagem_ticket_campos: 'nota,placa' });
	});
});
