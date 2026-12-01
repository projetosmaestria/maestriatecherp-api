/*
 * Testes das Notas Fiscais de Serviço Qive (services/vendas/nfse_qive e o cliente comum services/vendas/qive), sem
 * banco e sem a Qive: filtros, leitura da NFS-e (padrão nacional, ABRASF 2.x e 1.0), busca/ordem/página, o corpo do
 * POST à Qive, a leitura da resposta (XML em base64) e o paginador.
 * O fluxo completo (lista, prévia e XML) foi testado no banco real com um simulador da Qive.
 * Rodar: npx jest test/vendas/nfse_qive
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('node-fetch', () => jest.fn());

const fetch = require('node-fetch');
const regras = require('../../services/vendas/nfse_qive/regras');
const catalogo = require('../../services/vendas/nfse_qive/catalogo');
const cliente = require('../../services/vendas/qive/cliente');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const NACIONAL = `<?xml version="1.0" encoding="UTF-8"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">
<infNFSe Id="NFS35503082200000000000191000000000001226110000000001">
<xLocEmi>São Paulo</xLocEmi><xLocPrestacao>Campinas</xLocPrestacao><nNFSe>12</nNFSe><dhProc>2026-11-11T09:00:00-03:00</dhProc>
<emit><CNPJ>00000000000191</CNPJ><xNome>PRESTADOR TESTE &amp; CIA</xNome></emit>
<valores><vISSQN>25.00</vISSQN><vLiq>475.00</vLiq></valores>
<DPS versao="1.00"><infDPS Id="DPS1"><dhEmi>2026-11-10T14:33:00-03:00</dhEmi><dCompet>2026-11-01</dCompet>
<prest><CNPJ>00000000000191</CNPJ></prest><toma><CNPJ>11222333000181</CNPJ><xNome>TOMADOR TESTE</xNome></toma>
<serv><cServ><cTribNac>010701</cTribNac><xDescServ>Suporte técnico mensal</xDescServ></cServ></serv>
<valores><vServPrest><vServ>500.00</vServ></vServPrest><trib><tribMun><tpRetISSQN>2</tpRetISSQN></tribMun></trib></valores>
</infDPS></DPS></infNFSe></NFSe>`;

const ABRASF2 = `<CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd"><Nfse versao="2.02"><InfNfse Id="n1">
<Numero>202600000000045</Numero><CodigoVerificacao>AB12-CD34</CodigoVerificacao><DataEmissao>2026-11-05T10:00:00</DataEmissao>
<ValoresNfse><ValorIss>6.00</ValorIss><ValorLiquidoNfse>294.00</ValorLiquidoNfse></ValoresNfse>
<PrestadorServico><IdentificacaoPrestador><CpfCnpj><Cnpj>22333444000155</Cnpj></CpfCnpj></IdentificacaoPrestador><RazaoSocial>ÓTICA SERVIÇOS TESTE</RazaoSocial>
<Endereco><Numero>999</Numero></Endereco></PrestadorServico>
<OrgaoGerador><CodigoMunicipio>3550308</CodigoMunicipio></OrgaoGerador>
<DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico><Competencia>2026-10-01</Competencia>
<Servico><Valores><ValorServicos>300.00</ValorServicos></Valores><IssRetido>1</IssRetido><ItemListaServico>14.01</ItemListaServico><Discriminacao>Manutenção de equipamento</Discriminacao></Servico>
<Prestador><CpfCnpj><Cnpj>22333444000155</Cnpj></CpfCnpj></Prestador>
<Tomador><IdentificacaoTomador><CpfCnpj><Cpf>12345678909</Cpf></CpfCnpj></IdentificacaoTomador><RazaoSocial>PESSOA TESTE</RazaoSocial></Tomador>
</InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico></InfNfse></Nfse>
<NfseCancelamento><Confirmacao/></NfseCancelamento></CompNfse>`;

const ABRASF1 = `<ConsultarNfseResposta><ListaNfse><CompNfse><Nfse><InfNfse>
<Numero>77</Numero><CodigoVerificacao>XYZ</CodigoVerificacao><DataEmissao>2026-11-02T08:00:00</DataEmissao>
<Servico><Valores><ValorServicos>120,50</ValorServicos><IssRetido>2</IssRetido><ValorIss>2.41</ValorIss><ValorLiquidoNfse>120.50</ValorLiquidoNfse></Valores>
<ItemListaServico>0107</ItemListaServico><CodigoMunicipio>3509502</CodigoMunicipio><Discriminacao>Licença de software</Discriminacao></Servico>
<PrestadorServico><IdentificacaoPrestador><Cnpj>33444555000166</Cnpj></IdentificacaoPrestador><RazaoSocial>SOFTWARE TESTE</RazaoSocial></PrestadorServico>
<TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>11222333000181</Cnpj></CpfCnpj></IdentificacaoTomador><RazaoSocial>TOMADOR TESTE</RazaoSocial></TomadorServico>
</InfNfse></Nfse></CompNfse></ListaNfse></ConsultarNfseResposta>`;

describe('normalizarConsulta', () => {
	const hoje = new Date(2026, 10, 19);
	test('sem período: os últimos 10 dias, tomador e só o CNPJ da empresa, como o desktop', () => {
		expect(regras.normalizarConsulta({ empresa: '3' }, hoje)).toEqual({ empresa: 3, de: '2026-11-09', ate: '2026-11-19', tipo: 'tomador', somente_cnpj: true });
	});
	test('tipos do desktop (Tomador, Emissor, Intermediador) e validações', () => {
		expect(regras.normalizarConsulta({ empresa: 1, tipo: 'intermediador', somente_cnpj: 'N' }, hoje)).toMatchObject({ tipo: 'intermediador', somente_cnpj: false });
		expect(falha(() => regras.normalizarConsulta({ empresa: 1, tipo: 'recebidas' }, hoje)).message).toMatch(/Tipo/);
		expect(falha(() => regras.normalizarConsulta({}, hoje)).status).toBe(422);
		expect(falha(() => regras.normalizarConsulta({ empresa: 1, de: '2026-11-20', ate: '2026-11-01' }, hoje)).message).toMatch(/maior que a final/);
	});
});

describe('resumirNfse', () => {
	test('padrão nacional: chave, DPS, tomador, valores e ISS retido pelo tomador', () => {
		expect(regras.resumirNfse('q1', NACIONAL)).toEqual({
			id: 'q1', layout: 'nacional', numero: '12', chave_nfse: '35503082200000000000191000000000001226110000000001', codigo_verificacao: '',
			emissao: '2026-11-10', competencia: '2026-11-01',
			prestador_doc: '00000000000191', prestador: 'PRESTADOR TESTE & CIA', tomador_doc: '11222333000181', tomador: 'TOMADOR TESTE',
			intermediario_doc: '', intermediario: '', valor: 500, valor_liquido: 475, valor_iss: 25, iss_retido: true,
			item_servico: '010701', discriminacao: 'Suporte técnico mensal', municipio: 'Campinas', cancelada: false,
		});
	});
	test('ABRASF 2.x: número da nota (não o do endereço), tomador CPF, competência e cancelamento', () => {
		expect(regras.resumirNfse('q2', ABRASF2)).toMatchObject({
			layout: 'abrasf', numero: '202600000000045', codigo_verificacao: 'AB12-CD34', emissao: '2026-11-05', competencia: '2026-10-01',
			prestador_doc: '22333444000155', prestador: 'ÓTICA SERVIÇOS TESTE', tomador_doc: '12345678909', tomador: 'PESSOA TESTE',
			valor: 300, valor_liquido: 294, valor_iss: 6, iss_retido: true, item_servico: '14.01', discriminacao: 'Manutenção de equipamento',
			municipio: '3550308', cancelada: true,
		});
	});
	test('ABRASF 1.0: valores dentro do Servico e vírgula decimal', () => {
		expect(regras.resumirNfse('q3', ABRASF1)).toMatchObject({
			layout: 'abrasf', numero: '77', prestador_doc: '33444555000166', tomador_doc: '11222333000181', valor: 120.5, valor_iss: 2.41,
			iss_retido: false, municipio: '3509502', cancelada: false,
		});
	});
	test('XML original ilegível: usa o ABRASF da Qive; nenhum dos dois: fica na lista só com o id', () => {
		expect(regras.resumirNfse('q4', '<prefeitura><x>', ABRASF1)).toMatchObject({ layout: 'abrasf', numero: '77' });
		expect(regras.resumirNfse('q5', '<outro/>', '')).toMatchObject({ id: 'q5', layout: 'desconhecido', numero: '', valor: 0 });
	});
});

describe('lista', () => {
	const notas = [
		regras.resumirNfse('a', NACIONAL), regras.resumirNfse('b', ABRASF2), regras.resumirNfse('c', ABRASF1),
	];
	const lista = (q) => regras.aplicarLista(notas, regras.normalizarLista(q));
	test('padrão: emissão mais nova primeiro e total dos serviços', () => {
		const r = lista({});
		expect(r.data.map((n) => n.id)).toEqual(['a', 'b', 'c']);
		expect(r).toMatchObject({ total: 3, total_valor: 920.5 });
	});
	test('busca sem acento, por CNPJ com pontuação, por serviço e por código de verificação', () => {
		expect(lista({ texto: 'otica' }).data.map((n) => n.id)).toEqual(['b']);
		expect(lista({ texto: '33.444.555/0001-66' }).data.map((n) => n.id)).toEqual(['c']);
		expect(lista({ texto: 'licença' }).data.map((n) => n.id)).toEqual(['c']);
		expect(lista({ texto: 'ab12' }).data.map((n) => n.id)).toEqual(['b']);
	});
	test('número ordena como número; ordem desconhecida volta à padrão; página', () => {
		expect(lista({ ordem: '[{"campo":"numero","ordem":"asc"}]' }).data.map((n) => n.numero)).toEqual(['12', '77', '202600000000045']);
		expect(lista({ ordem: '[{"campo":"xpto","ordem":"asc"}]' }).data[0].id).toBe('a');
		expect(lista({ offset: 2, limit: 1 })).toMatchObject({ total: 3, data: [{ id: 'c' }] });
	});
	test('id da Qive', () => {
		expect(regras.idValido('6f1c-AB_9.x')).toBe(true);
		expect(regras.idValido("1' OR 1=1")).toBe(false);
		expect(regras.idValido('')).toBe(false);
	});
	test('as colunas ordenáveis existem nas regras', () => {
		Object.values(catalogo.colunas()).filter((c) => c.ordem).forEach((c) => expect(regras.ORDENACOES).toContain(c.ordem));
	});
});

describe('cliente da Qive (NFS-e)', () => {
	const config = { apiId: 'ID', apiKey: 'KEY', homologacao: false };
	const responder = (corpo, status = 200) => ({ ok: status < 300, status, json: async () => corpo, headers: { get: () => null } });
	beforeEach(() => { fetch.mockReset(); process.env.QIVE_URL_BASE = 'http://127.0.0.1:4010'; });
	afterAll(() => { delete process.env.QIVE_URL_BASE; });

	test('corpo do POST como o desktop: ownerRoles, EmitterCnpj, CreatedAt até 23:59:59 e Paginator', () => {
		expect(cliente.consultaNfse({ papel: 'taker', cnpj: '11222333000181', de: '2026-11-01', ate: '2026-11-19', paginador: 'p2' })).toEqual({
			fields: ['id', 'xmlAbrasf', 'originalXml'],
			Filters: { ownerRoles: ['taker'], EmitterCnpj: ['11222333000181'], CreatedAt: { From: '2026-11-01', To: '2026-11-19 23:59:59' } },
			Paginator: 'p2',
		});
		expect(cliente.consultaNfse({ papel: 'emitter', de: '2026-11-01', ate: '2026-11-01' }).Filters.EmitterCnpj).toBeUndefined();
	});
	test('resposta: XML em base64 e o paginador', () => {
		expect(cliente.nfseDoCorpo({ total: 1, paginator: 'p2', nfses: [{ id: 'q1', originalXml: b64(NACIONAL), xmlAbrasf: b64(ABRASF1) }] }))
			.toEqual({ notas: [{ id: 'q1', xml: NACIONAL, xmlAbrasf: ABRASF1 }], paginador: 'p2' });
		expect(cliente.nfseDoCorpo({ total: 0, nfses: [] })).toEqual({ notas: [], paginador: '' });
	});
	test('segue o paginador até acabar, com POST e as chaves nos cabeçalhos', async () => {
		fetch
			.mockResolvedValueOnce(responder({ total: 2, paginator: 'p2', nfses: [{ id: 'a', originalXml: b64('<a/>') }] }))
			.mockResolvedValueOnce(responder({ total: 2, paginator: '', nfses: [{ id: 'b', originalXml: b64('<b/>') }] }));
		const r = await cliente.buscarNfse(config, { papel: 'taker', de: '2026-11-01', ate: '2026-11-02', maximo: 2000 });
		expect(r).toEqual({ notas: [{ id: 'a', xml: '<a/>', xmlAbrasf: '' }, { id: 'b', xml: '<b/>', xmlAbrasf: '' }], truncado: false });
		const [url, opcoes] = fetch.mock.calls[1];
		expect(url).toBe('http://127.0.0.1:4010/v1/dfe/nfse');
		expect(opcoes).toMatchObject({ method: 'POST', headers: { 'X-API-ID': 'ID', 'X-API-KEY': 'KEY', 'X-Use-ApiGateway': 'always' } });
		expect(JSON.parse(opcoes.body).Paginator).toBe('p2');
	});
	test('paginador repetido encerra; o máximo trunca e avisa', async () => {
		fetch.mockResolvedValue(responder({ total: 9, paginator: 'mesmo', nfses: [{ id: 'a', originalXml: '' }] }));
		await expect(cliente.buscarNfse(config, { papel: 'taker', de: '2026-11-01', ate: '2026-11-02', maximo: 100 })).resolves.toMatchObject({ truncado: false });
		expect(fetch).toHaveBeenCalledTimes(2);
		fetch.mockReset();
		fetch.mockResolvedValue(responder({ total: 9, paginator: `p${Math.random()}`, nfses: [{ id: 'a' }, { id: 'b' }] }));
		await expect(cliente.buscarNfse(config, { papel: 'taker', de: '2026-11-01', ate: '2026-11-02', maximo: 3 })).resolves.toMatchObject({ truncado: true, notas: { length: 3 } });
	});
	test('acesso recusado e endereço externo sem QIVE_LIBERADO', async () => {
		fetch.mockResolvedValue(responder({ message: 'Unauthorized' }, 401));
		await expect(cliente.buscarNfse(config, { papel: 'taker', de: '2026-11-01', ate: '2026-11-02', maximo: 10 })).rejects.toMatchObject({ status: 502 });
		delete process.env.QIVE_URL_BASE;
		await expect(cliente.buscarNfse(config, { papel: 'taker', de: '2026-11-01', ate: '2026-11-02', maximo: 10 })).rejects.toMatchObject({ status: 503 });
	});
});
