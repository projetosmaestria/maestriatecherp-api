/*
 * DC-e pelo SysNF (services/fiscal/sysnf/dce.js, dce_payload.js e controllers/fiscal/sysnf_dce.js), sem banco e sem rede: a linha de
 * declaracao_conteudo_eletronica em memória e HTTP simulado. Rodar: npx jest test/fiscal/sysnf_dce.test
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: (n) => process.env[n], porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => {
	const norm = (s) => s.replace(/\s+/g, ' ').trim();
	return {
		emTransacao: jest.fn(async (t, rotina) => rotina('t')),
		consultar: jest.fn(async (sql) => {
			const s = norm(sql);
			if (/declaracao_conteudo_eletronica/.test(s)) return mockDb.linha ? [{ ...mockDb.linha, RECEBIMENTO: (mockDb.linha.DATA_HORA_RECEBIMENTO || '').replace(' ', 'T') || null, CANCELAMENTO: null }] : [];
			if (/FROM teste_principal\.parametro_dce/.test(s)) return mockDb.param ? [{ ...mockDb.param }] : [];
			if (/FROM teste_principal\.cad_nf/.test(s)) return mockDb.nota ? [{ ...mockDb.nota }] : [];
			if (/FROM teste_principal\.empresas/.test(s)) return [{ ...mockDb.empresa }];
			if (/FROM teste_publico\.cad_clie/.test(s)) return [{ ...mockDb.cliente }];
			if (/FROM teste_publico\.municipios/.test(s)) return [{ nome: 'Maringá' }];
			if (/FROM teste_principal\.mvto_produtos/.test(s)) return mockDb.itens;
			throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
		}),
		executar: jest.fn(async (sql, repl) => {
			const s = norm(sql);
			if (/parametro_dce/.test(s)) { mockDb.param = { ID: 1, AMBIENTE: repl.a, insert: /^INSERT/.test(s), sql: s }; return 1; }
			if (/^INSERT/.test(s)) { mockDb.linha = { ID: 5, NOTA_FISCAL_ID: repl.id, SITUACAO: 0 }; return 1; }
			if (/^DELETE/.test(s)) { mockDb.linha = null; return 1; }
			if (/^UPDATE teste_principal\.declaracao/.test(s)) {
				if (repl.chave_atual && repl.chave_atual !== mockDb.linha.CHAVE) return 0;
				for (const [, col] of s.split('WHERE')[0].matchAll(/(\w+) = :\1/g)) mockDb.linha[col] = repl[col];
				return 1;
			}
			throw new Error(`comando não previsto: ${s.slice(0, 120)}`);
		}),
	};
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const faturamentos = require('../../controllers/financeiro/faturamento_acoes');
const { dce, parametros } = require('../../services/fiscal/sysnf');
const payload = require('../../services/fiscal/sysnf/dce_payload');
const controller = require('../../controllers/fiscal/sysnf_dce');

const ENV = { SYSNF_LIBERADO: 'S' };
const AGORA = new Date('2026-12-25T18:00:00Z');
const DEPOIS = new Date('2026-12-25T18:10:00Z');
const PROT = '9412600000123456';
const JUST = 'Remessa cancelada pelo cliente';

function resposta(status, corpo, tipo = 'application/json') {
	return { ok: status < 300, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? tipo : null) }, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)), buffer: async () => Buffer.from(corpo) };
}
const XML = '<dceProc><DCe><infDCe Id="x"><xNome>São</xNome></infDCe></DCe></dceProc>';
/** HTTP por trecho do caminho; `chamadas` guarda método, caminho e corpo. */
function http(rotas) {
	const f = jest.fn(async (url, op) => {
		const caminho = url.replace('https://sysnf.exemplo.com.br/api/v1/dce', '');
		f.chamadas.push({ metodo: op.method, caminho, corpo: op.body ? JSON.parse(op.body) : null });
		const achada = rotas.find(([re]) => re.test(`${op.method} ${caminho}`));
		if (!achada) throw new Error(`rota não prevista: ${op.method} ${caminho}`);
		return typeof achada[1] === 'function' ? achada[1]() : achada[1];
	});
	f.chamadas = [];
	return f;
}
const cai = () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); };
const rXml = [/GET .*\/xml$/, resposta(200, XML, 'application/xml')];
const autorizada = [/POST \/emitir/, resposta(200, { sucesso: true, situacao: 'autorizada', protocolo: PROT, digest_value: 'abc=', data_autorizacao: '2026-12-25T15:00:05-03:00', cStat: '100', mensagem: '100 - Autorizado' })];
const emitir = (h) => dce.emitir(77, { http: h, env: ENV, agora: AGORA });
const consultar = (h, agora = DEPOIS) => dce.consultar(77, { http: h, env: ENV, agora });
const erro = (p) => p.then(() => { throw new Error('deveria falhar'); }, (e) => e);

beforeEach(() => {
	process.env.SYSNF_TOKEN = 'fk_TESTE';
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	faturamentos.visivel.mockResolvedValue(true);
	jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mockDb, {
		linha: null, param: { ID: 1, AMBIENTE: 'HOMOLOGACAO' },
		nota: { CODIGO: 77, FILIAL: 1, NUMERO_NF: 10, CANCELADA: 'N', CLI_FOR: 'C', CODIGO_CLI_FOR: 3, SITUACAO_NFE: 'N', ORIGEM_SERIE: 'P', ENT_SAI: 'S', ENDERECO_CLI_FOR: 'Rua das Palmeiras', NUMERO_CLI_FOR: '', BAIRRO_CLI_FOR: 'Zona 7', ESTADO_CLI_FOR: 'pr', CEP_CLI_FOR: '87030-000', CODIGO_IBGE_CLI_FOR: '4115200' },
		empresa: { FILIAL: 1, CNPJ: '11.222.333/0001-81', RAZAO_SOCIAL: 'Associação Exemplo', INSCRICAO: 'ISENTO', TELEFONE: '(44) 3333-4444', ENDERECO: 'Av. Brasil', NUMERO: '1', BAIRRO: 'Centro', COD_CIDADE_IBGE: 4115200, MUNICIPIO: 'Maringá', ESTADO: 'PR', CEP: '87013-000', SYSNF_URL: 'https://sysnf.exemplo.com.br', SYSNF_TOKEN_EMITENTE: 'et_TESTE', SYSNF_TIPOS: 'nfe,dce' },
		cliente: { documento: '111.444.777-35', nome: 'João Exemplo', telefone: '', logradouro: 'Outra rua', municipio_ibge: '4113700' },
		itens: [{ item: 1, descricao: 'Livro usado', ncm: '4901.99.00', quantidade: 3, unitario: 10, total: 30 }, { item: 2, descricao: 'Brinde', ncm: null, quantidade: 3, unitario: 3.3, total: 10 }],
	});
});

describe('corpo', () => {
	test('segue o desktop, sem autXML, e fecha os valores', async () => {
		const h = http([autorizada, rXml]);
		await emitir(h);
		const { corpo } = h.chamadas[0];
		expect(corpo).toMatchObject({
			empresa_cnpj: '11222333000181', ambiente: 'homologacao', serie: '1', numero: '77', data_emissao: '2026-12-25T15:00:00-03:00',
			dest: { CPF: '11144477735', enderDest: { xLgr: 'Rua das Palmeiras', nro: 'S/N', cMun: '4115200', UF: 'PR', CEP: '87030000' } },
			total: { vDC: '40.00' }, transp: { modTrans: '0', CNPJTransp: '34028316000103' },
		});
		expect(corpo.autXML).toBeUndefined();
		expect(corpo.dest.enderDest.fone).toBeUndefined();
		expect(corpo.det[0].prod).toMatchObject({ NCM: '49019900', qCom: '3.0000', vUnCom: '10.00000000', vProd: '30.00' });
		expect(corpo.det[1].prod).toMatchObject({ NCM: '00000000', vUnCom: '3.33333333', vProd: '10.00' });      // 3 x 3,30 não fecha com 10
	});
	test('a chave é a que o SysNF monta (conferida com ele em 25/12/2026)', () => {
		const corpo = { empresa_cnpj: '11222333000181', serie: '1', numero: '99263', data_emissao: '2026-12-25T18:27:54-03:00', codigo_numerico: '082761', emit: { enderEmit: { cMun: '4115200' } } };
		expect(payload.montarChave(corpo)).toBe('41261211222333000181990010000992631200827617');
	});
	test('lista todas as pendências do cadastro de uma vez e não trava a nota', async () => {
		Object.assign(mockDb.nota, { CEP_CLI_FOR: '', BAIRRO_CLI_FOR: '' });
		mockDb.cliente.documento = '123';
		mockDb.itens[1].total = 0;
		const e = await erro(emitir(http([])));
		expect(e.status).toBe(422);
		expect(e.erros).toHaveLength(4);
		expect(mockDb.linha).toBeNull();
	});
	test('avisa da inscrição estadual e da NF-e autorizada', async () => {
		expect((await dce.previa(77, { env: ENV })).avisos).toEqual([]);
		mockDb.empresa.INSCRICAO = '90.123'; mockDb.nota.SITUACAO_NFE = 'A';
		const p = await dce.previa(77, { env: ENV });
		expect(p.pronto).toBe(true);
		expect(p.avisos).toHaveLength(2);
		expect(p.itens).toEqual([{ descricao: 'Livro usado', quantidade: 3, total: 30 }, { descricao: 'Brinde', quantidade: 3, total: 10 }]);
		expect(p.total).toBe(40);
	});
});

describe('transmitir', () => {
	test('autorizada: grava como o desktop, com o XML em ASCII', async () => {
		const r = await emitir(http([autorizada, rXml]));
		expect(r).toMatchObject({ situacao: 'A', protocolo: PROT, xml_gravado: true });
		expect(mockDb.linha).toMatchObject({ AMBIENTE: 'taHomologacao', SITUACAO: 100, CODIGO_RETORNO: '100', PROTOCOLO_RETORNO: PROT, DATA_HORA_RECEBIMENTO: '2026-12-25 15:00:05', CHAVE: r.chave_acesso });
		expect(mockDb.linha.XML_RESPOSTA).toContain('S&#227;o');
		expect((await erro(emitir(http([])))).status).toBe(409);
	});
	test('a chave já está gravada antes de o pedido sair', async () => {
		let antes;
		await emitir(http([[/POST \/emitir/, () => { antes = { ...mockDb.linha }; return autorizada[1]; }], rXml]));
		expect(antes.SITUACAO).toBe(0);
		expect(antes.CHAVE).toBe(mockDb.linha.CHAVE);
	});
	test('rejeitada: não guarda XML (o desktop imprimiria) e pode transmitir de novo', async () => {
		const e = await erro(emitir(http([[/emitir/, resposta(400, { sucesso: false, situacao: 'rejeitada', cStat: '812', mensagem: '812 - Emitente contribuinte' })]])));
		expect(e).toMatchObject({ status: 422, situacao: 'R', codigo: '812' });
		expect(dce.situacaoDe(mockDb.linha)).toBe('R');
		expect(mockDb.linha.XML_RESPOSTA).toBeNull();
		expect((await emitir(http([autorizada, rXml]))).situacao).toBe('A');
	});
	test.each([['rede', cai], ['202', resposta(202, { sucesso: false, situacao: 'pendente', mensagem: 'sem resposta' })], ['erro 500', resposta(500, { sucesso: false, codigo: 'erro_interno', erro: 'x' })]])('%s: fica pendente e nunca reenvia', async (_, r) => {
		const e = await erro(emitir(http([[/emitir/, r]])));
		expect(e).toMatchObject({ status: 504, situacao: 'P' });
		const h = http([]);
		expect((await erro(emitir(h))).situacao).toBe('P');
		expect(h).not.toHaveBeenCalled();
	});
	test.each([[422, 'dados_invalidos'], [503, 'leiaute_indisponivel'], [403, 'tipo_nao_habilitado']])('%s %s: recusado antes da SEFAZ não deixa rastro', async (status, codigo) => {
		await erro(emitir(http([[/emitir/, resposta(status, { sucesso: false, codigo, erro: 'recusado' })]])));
		expect(mockDb.linha).toBeNull();
	});
	test('número já usado no SysNF: fica com a chave de lá, para consultar', async () => {
		const outra = '41261211222333000181990010000000771200000017';
		const e = await erro(emitir(http([[/emitir/, resposta(409, { sucesso: false, codigo: 'numero_ja_utilizado', chave_acesso: outra })]])));
		expect(e).toMatchObject({ status: 409, situacao: 'P' });
		expect(mockDb.linha.CHAVE).toBe(outra);
	});
	test.each([[{ CANCELADA: 'S' }], [{ ENT_SAI: 'E' }], [{ ORIGEM_SERIE: 'T' }]])('não vale para %o', async (campos) => {
		Object.assign(mockDb.nota, campos);
		expect((await erro(emitir(http([])))).status).toBe(409);
	});
	test('empresa sem a DC-e marcada', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfe';
		expect(await erro(emitir(http([])))).toMatchObject({ status: 409, codigo: 'dce_nao_habilitada' });
	});
});

describe('consultar', () => {
	const sefaz = (situacao, cStat, extra = {}) => [/GET .*sefaz=1/, resposta(200, { sucesso: true, sefaz: { situacao, cStat, xMotivo: 'motivo', protocolo: PROT, data_autorizacao: '2026-12-25T15:00:05-03:00', ...extra } })];
	const pendente = async () => { await erro(emitir(http([[/emitir/, cai]]))); };
	test('pendente autorizada na SEFAZ completa os dados', async () => {
		await pendente();
		expect(await consultar(http([sefaz('autorizada', '100'), rXml]))).toMatchObject({ situacao: 'A', atualizado: true });
		expect(mockDb.linha).toMatchObject({ SITUACAO: 100, PROTOCOLO_RETORNO: PROT });
	});
	test.each([['217 da SEFAZ', () => sefaz('nao_consta', '217')], ['404 do SysNF', () => [/sefaz=1/, resposta(404, { sucesso: false, codigo: 'nao_encontrado' })]]])('pendente não recebida (%s) libera a transmissão', async (_, r) => {
		await pendente();
		expect((await consultar(http([r()]))).situacao).toBe('R');
		expect((await emitir(http([autorizada, rXml]))).situacao).toBe('A');
	});
	test('cancelada fora do MaestriaTech', async () => {
		await emitir(http([autorizada, rXml]));
		const ev = '<procEventoDCe><retEventoDCe><infEvento><cStat>135</cStat><dhRegEvento>2026-12-25T16:00:00-03:00</dhRegEvento><nProt>9412600000999999</nProt></infEvento></retEventoDCe></procEventoDCe>';
		expect((await consultar(http([sefaz('cancelada', '101'), [/tipo=cancelamento/, resposta(200, ev, 'application/xml')]]))).situacao).toBe('C');
		expect(mockDb.linha).toMatchObject({ PROTOCOLO_CANCELAMENTO: '9412600000999999', DATA_HORA_CANCELAMENTO: '2026-12-25 16:00:00', PROTOCOLO_RETORNO: PROT });
	});
	test('sem situação da SEFAZ nada muda; a do desktop não está no SysNF', async () => {
		await emitir(http([autorizada, rXml]));
		expect((await consultar(http([sefaz('desconhecida', '')]))).atualizado).toBe(false);
		expect(await erro(consultar(http([[/sefaz=1/, resposta(404, { sucesso: false })]])))).toMatchObject({ status: 404, codigo: 'fora_do_sysnf' });
	});
	test('não consulta enquanto a transmissão pode estar em andamento', async () => {
		mockDb.linha = { ID: 5, SITUACAO: 0, CHAVE: '41261211222333000181990010000992631200827617', DATA_HORA_RECEBIMENTO: '2026-12-25 15:00:00', DESCRICAO_RETORNO: 'Em transmissão pelo MaestriaTech' };
		expect((await erro(consultar(http([]), new Date('2026-12-25T18:01:00Z')))).status).toBe(409);
	});
});

describe('cancelar, DACE e XML', () => {
	beforeEach(async () => { await emitir(http([autorizada, rXml])); });
	const cancelar = (r, justificativa = JUST) => dce.cancelar(77, { justificativa }, { http: http([[/cancelar/, r]]), env: ENV });
	test('cancela e guarda o protocolo do evento', async () => {
		expect((await cancelar(resposta(200, { sucesso: true, cStat: '135', protocolo: '9412600000999999', data_registro: '2026-12-25T16:00:00-03:00', mensagem: 'ok' }))).situacao).toBe('C');
		expect(mockDb.linha).toMatchObject({ CODIGO_CANCELAMENTO: '135', PROTOCOLO_CANCELAMENTO: '9412600000999999', SITUACAO: 100 });
	});
	test('justificativa curta, prazo vencido e sem resposta', async () => {
		expect((await erro(cancelar(null, 'curta'))).status).toBe(422);
		expect((await erro(cancelar(resposta(400, { sucesso: false, codigo: 'evento_recusado', erro: '501 - Prazo' })))).status).toBe(422);
		expect((await erro(cancelar(resposta(202, { sucesso: false, codigo: 'evento_pendente', erro: 'x' })))).status).toBe(504);
		expect(dce.situacaoDe(mockDb.linha)).toBe('A');
	});
	test('DACE sai do XML guardado, inclusive o do desktop', async () => {
		const h = http([[/POST \/dace/, resposta(200, '%PDF-1.4', 'application/pdf')]]);
		await dce.dace(77, { http: h, env: ENV });
		expect(h.chamadas[0].corpo).toMatchObject({ empresa_cnpj: '11222333000181' });
		expect((await dce.xml(77)).buffer.toString()).toContain('dceProc');
	});
	test('chave do desktop (Id cortado em 44 posições) é lida do XML', () => {
		const chave = '41261211222333000181990010000992631200827617';
		expect(dce.chaveDaLinha({ CHAVE: `DCe${chave}`.slice(0, 44), XML_RESPOSTA: `<infDCe Id="DCe${chave}">` })).toBe(chave);
	});
});

describe('ambiente e rotas', () => {
	test('sem parametro_dce vale homologação e a linha nova não liga a DC-e do desktop', async () => {
		mockDb.param = null;
		expect(await dce.ambienteDaEmpresa(1)).toBe('homologacao');
		await dce.gravarAmbiente(1, 'producao');
		expect(mockDb.param).toMatchObject({ AMBIENTE: 'PRODUCAO', insert: true });
		expect(mockDb.param.sql).toContain("'N'");
		await expect(dce.gravarAmbiente(1, 'x')).rejects.toBeInstanceOf(parametros.ErroParametros);
	});
	test('permissão 033.20, nota que o usuário não vê e auditoria', async () => {
		const res = () => { const r = { status: jest.fn(() => r), json: jest.fn((c) => { r.corpo = c; return r; }) }; return r; };
		const req = { params: { id: 77 }, userId: 1, body: {} };
		helper.verificarPermissao.mockResolvedValueOnce(false);
		let r = res(); await controller.situacao(req, r);
		expect(r.status).toHaveBeenCalledWith(403);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('033.20', 1);
		faturamentos.visivel.mockResolvedValueOnce(false);
		r = res(); await controller.emitir(req, r);
		expect(r.status).toHaveBeenCalledWith(404);
		r = res(); await controller.situacao(req, r);
		expect(r.corpo).toMatchObject({ situacao: 'N', acoes: { transmitir: true, cancelar: false } });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
