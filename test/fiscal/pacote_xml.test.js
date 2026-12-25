/* Pacote mensal de XML (services/fiscal/pacote_xml): regras puras e o envio automático com o banco em memória. */
const mockEstado = {};
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn(async (sql, repl) => {
		if (/FROM teste_principal\.pacote_xml_envio/.test(sql)) return mockEstado.envio ? [{ ...mockEstado.envio }] : [];
		if (/cad_vend/.test(sql)) return (/'CONTADOR'/.test(sql) ? mockEstado.contadores : [1]).map((codigo) => ({ codigo }));
		throw new Error(`consulta inesperada: ${sql} ${JSON.stringify(repl)}`);
	}),
	inserir: jest.fn(async () => { if (mockEstado.duplicado) throw new Error('Duplicate entry'); mockEstado.envio = { id: 7, situacao: 'PROCESSANDO', tentativas: 1, inicio: mockEstado.hoje }; return 7; }),
	executar: jest.fn(async (sql, repl) => {
		if (/'INTERROMPIDO'/.test(sql)) mockEstado.envio.situacao = 'INTERROMPIDO';
		else if (/TENTATIVAS \+ 1/.test(sql)) Object.assign(mockEstado.envio, { situacao: 'PROCESSANDO', tentativas: mockEstado.envio.tentativas + 1, inicio: mockEstado.hoje });
		else {
			if (mockEstado.gravarFalha) throw new Error('banco fora do ar');
			Object.assign(mockEstado.envio, { situacao: repl.situacao, gravado: repl });
		}
		return 1;
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, c) => c) }));

const r = require('../../services/fiscal/pacote_xml/regras');
const envio = require('../../services/fiscal/pacote_xml/envio');

const CHAVE = '41261033002620000380550010000041651004522971';
const doc = (extra) => ({ modelo: '55', classe: 'AUTORIZADA', autorizado: true, chave: CHAVE, serie_nome: '1', numero: 4165, ...extra });
const caminhos = (x) => x.arquivos.map((a) => `${a.pasta}/${a.nome}`);

describe('regras do pacote', () => {
	test('mês: formato, futuro e último dia', () => {
		expect(r.conferirMes('2028-02', '2028-03-01')).toEqual({ mes: '2028-02', de: '2028-02-01', ate: '2028-02-29' });
		expect(() => r.conferirMes('2026-13', '2026-12-24')).toThrow('AAAA-MM');
		expect(() => r.conferirMes(undefined, '2026-12-24')).toThrow('AAAA-MM');
		expect(() => r.conferirMes('2027-01', '2026-12-24')).toThrow('já começou');
	});
	test('situação: cancelada vence; MDF-e encerrado é autorizado; sem retorno fica pendente', () => {
		expect(r.classificar({ modelo: '55', cancelada: 'S', situacoes: ['A'] })).toBe('CANCELADA');
		expect(r.classificar({ modelo: '58', situacoes: ['E'] })).toBe('AUTORIZADA');
		expect(r.classificar({ modelo: '55', situacoes: ['E'] })).toBe('PENDENTE');
		expect(r.classificar({ modelo: '21', situacoes: [''] })).toBe('AUTORIZADA');
	});
	test('nota com carta de correção e nota cancelada com o evento', () => {
		expect(caminhos(r.arquivosProprio(doc(), { xml: '<nfeProc/>', carta: '<procEventoNFe/>' }))).toEqual([`NF-e/${CHAVE}.xml`, `NF-e/Cartas de correcao/${CHAVE}-carta-de-correcao.xml`]);
		const c = r.arquivosProprio(doc({ classe: 'CANCELADA' }), { xml: '<nfeProc/>', cancelamento: Buffer.from('<procEventoNFe/>') });
		expect(caminhos(c)).toEqual([`NF-e/${CHAVE}.xml`, `NF-e/Cancelamentos/${CHAVE}-cancelamento.xml`]);
		expect(c.aviso).toBe('');
		expect(r.arquivosProprio(doc({ classe: 'CANCELADA' }), { xml: '<nfeProc/>' }).aviso).toBe(r.MOTIVOS.semEvento);
	});
	test('falta só para quem deveria ter XML', () => {
		expect(r.arquivosProprio(doc(), {}).falta).toBe(r.MOTIVOS.falta);
		expect(r.arquivosProprio(doc(), { xml: 'erro de gravação' }).falta).toBe(r.MOTIVOS.falta);
		expect(r.arquivosProprio(doc({ modelo: '57' }), undefined).falta).toBe(r.MOTIVOS.faltaTransporte);
		for (const [d, aviso] of [[{ classe: 'PENDENTE' }, 'pendente'], [{ modelo: '21' }, 'semModelo'], [{ classe: 'CANCELADA', autorizado: false }, 'canceladaAntes']]) {
			expect(r.arquivosProprio(doc(d), {})).toEqual({ arquivos: [], aviso: r.MOTIVOS[aviso] });
		}
	});
	test('NFS-e em série de NF-e vai para a pasta de NFS-e', () => {
		expect(caminhos(r.arquivosProprio(doc({ chave: '' }), { nfse: '<CompNfse/>' }))[0]).toMatch(/^NFS-e\//);
	});
	test('recebidos: XML, resumo, sem XML e papel', () => {
		expect(caminhos(r.arquivosRecebido(doc(), '<nfeProc/>'))).toEqual([`Recebidas/NF-e/${CHAVE}.xml`]);
		expect(r.arquivosRecebido(doc({ resumo: true }), '').falta).toBe(r.MOTIVOS.resumo);
		expect(r.arquivosRecebido(doc(), '').falta).toBe(r.MOTIVOS.faltaRecebida);
		expect(r.arquivosRecebido(doc({ chave: '' }), '').aviso).toBe(r.MOTIVOS.papel);
	});
	test('nome repetido no .zip e nome do pacote', () => {
		const usados = new Set();
		expect([1, 2, 3].map(() => r.caminhoLivre(usados, { pasta: 'NF-e', nome: 'A.xml' }))).toEqual(['NF-e/A.xml', 'NF-e/A-2.xml', 'NF-e/A-3.xml']);
		expect(r.nomePacote({ nome: 'Construção & Cia "Ltda"', filial: 2 }, '2026-11')).toBe('xml-2026-11-construcao-cia-ltda-2.zip');
	});
	test('resumo separa falta, pendente e aviso', () => {
		const l = (x) => ({ origem: 'EMITIDO', tipo: 'NF-e', situacao: 'AUTORIZADA', no_pacote: true, valor: 0.1, ...x });
		const s = r.resumir([l(), l({ valor: 0.2 }), l({ falta: 'x', no_pacote: false, valor: 0 }), l({ situacao: 'PENDENTE', aviso: 'x', no_pacote: false }), l({ situacao: 'CANCELADA', aviso: 'x' })], [{}]);
		expect(s).toMatchObject({ documentos: 5, no_pacote: 3, faltantes: 1, pendentes: 1, avisos: 1, inutilizacoes: 1 });
		expect(s.tipos[0].valor).toBe(0.3);
		expect(r.descreverResumo(r.resumir([]))).toBe('Nenhum documento no mês.');
	});
	test('janela do envio e última tentativa', () => {
		expect(['2026-12-01', '2026-12-02', '2026-12-07', '2026-12-08'].map((d) => r.naJanela(d, 2))).toEqual([false, true, true, false]);
		expect([r.ultimaTentativa('2026-12-06', 2), r.ultimaTentativa('2026-12-07', 2)]).toEqual([false, true]);
		expect([r.ultimaTentativa('2027-02-27', 28), r.ultimaTentativa('2027-02-28', 28)]).toEqual([false, true]);
	});
	test('destinatários: os do parâmetro ou o do contador, com o "=" do desktop', () => {
		expect(r.destinatarios('a@x.com.br; b@x.com.br;a@x.com.br', 'c@x.com.br')).toEqual({ emails: ['a@x.com.br', 'b@x.com.br'], origem: 'PARAMETRO' });
		expect(r.destinatarios('', 'c=x.com.br')).toEqual({ emails: ['c@x.com.br'], origem: 'CADASTRO' });
		expect(r.destinatarios(null, 'sem email').emails).toEqual([]);
	});
});

describe('envio automático', () => {
	const RESUMO = { documentos: 3, no_pacote: 3, faltantes: 0, pendentes: 0, avisos: 0, inutilizacoes: 0 };
	const config = (extra) => ({ filial: 1, nome: 'Exemplo', envio: 'EMAIL', dia: 2, email: '', email_contador: 'contador@exemplo.com.br', ...extra });
	let deps; let descartar;
	const rodar = (dia, extra) => { mockEstado.hoje = dia; return envio.enviarEmpresa(config(extra), dia, deps); };
	beforeEach(() => {
		for (const k of Object.keys(mockEstado)) delete mockEstado[k];
		mockEstado.contadores = [18];
		descartar = jest.fn();
		deps = {
			criar: jest.fn(async () => 1), smtp: jest.fn(async () => ({ transporte: {}, de: 'empresa@exemplo.com.br' })), enviar: jest.fn(async () => ({ rejected: [] })),
			montar: jest.fn(async () => ({ empresa: { nome: 'Exemplo', cnpj: '1' }, mes: '2026-11', nome: 'x.zip', caminho: '/tmp/x.zip', tamanho: 1000, resumo: RESUMO, descartar })),
		};
	});
	test('envia o mês anterior uma vez só, com o anexo', async () => {
		expect(await rodar('2026-12-01')).toBeNull();
		expect(await rodar('2026-12-02')).toBe('CONCLUIDO');
		expect(deps.montar.mock.calls[0][0]).toEqual({ filial: 1, mes: '2026-11' });
		expect(deps.enviar.mock.calls[0][1]).toMatchObject({ to: ['contador@exemplo.com.br'], attachments: [{ filename: 'x.zip' }] });
		expect(await rodar('2026-12-02')).toBeNull();
		expect(await rodar('2026-12-03')).toBeNull();
		expect(deps.enviar).toHaveBeenCalledTimes(1);
		expect(deps.criar).not.toHaveBeenCalled();
		expect(descartar).toHaveBeenCalledTimes(1);
	});
	test('desligado ou reservado por outra instância: nada', async () => {
		expect(await rodar('2026-12-02', { envio: 'NAO_ENVIAR' })).toBeNull();
		mockEstado.duplicado = true;
		expect(await rodar('2026-12-02')).toBeNull();
		expect(deps.montar).not.toHaveBeenCalled();
	});
	test('acima de 15 MB vai sem anexo; mês vazio também', async () => {
		deps.montar.mockResolvedValueOnce({ empresa: { nome: 'E' }, tamanho: r.LIMITE_ANEXO + 1, resumo: RESUMO, descartar });
		await rodar('2026-12-02');
		expect(deps.enviar.mock.calls[0][1]).toMatchObject({ attachments: [], text: expect.stringContaining('passou de 15 MB') });
		mockEstado.envio = null;
		deps.montar.mockResolvedValueOnce({ empresa: { nome: 'E' }, tamanho: 9, resumo: r.resumir([]), descartar });
		await rodar('2026-12-02');
		expect(deps.enviar.mock.calls[1][1]).toMatchObject({ attachments: [], text: expect.stringContaining('não tem documentos') });
	});
	test('falha: avisa na primeira e na última e tenta uma vez por dia', async () => {
		deps.enviar.mockRejectedValue(new Error('ECONNREFUSED'));
		for (const d of [2, 3, 4, 5, 6, 7]) expect(await rodar(`2026-12-0${d}`)).toBe('ERRO');
		expect(await rodar('2026-12-08')).toBeNull();
		expect(deps.criar).toHaveBeenCalledTimes(2);
		expect(deps.criar.mock.calls[1][1].mensagem).toContain('última tentativa');
	});
	test('e-mail saiu e a gravação falhou: não reenvia, vira interrompido no dia seguinte', async () => {
		mockEstado.gravarFalha = true;
		await expect(rodar('2026-12-02')).rejects.toThrow('banco fora do ar');
		mockEstado.gravarFalha = false;
		expect(await rodar('2026-12-03')).toBe('INTERROMPIDO');
		expect(await rodar('2026-12-04')).toBeNull();
		expect(deps.enviar).toHaveBeenCalledTimes(1);
		expect(deps.criar).toHaveBeenCalledTimes(1);
	});
	test('sem destinatário: erro explicado, sem enviar', async () => {
		expect(await rodar('2026-12-02', { email_contador: '' })).toBe('ERRO');
		expect(deps.enviar).not.toHaveBeenCalled();
		expect(mockEstado.envio.gravado.mensagem).toContain('Nenhum e-mail válido');
	});
	test('aviso no sino: contadores (ou supervisores) e, com faltas, os supervisores', async () => {
		deps.montar.mockResolvedValueOnce({ empresa: { nome: 'E' }, tamanho: 0, resumo: { ...RESUMO, faltantes: 2 }, descartar });
		expect(await rodar('2026-12-02', { envio: 'AVISO_SINO' })).toBe('CONCLUIDO');
		expect(deps.criar.mock.calls.map((c) => c[0])).toEqual([18, 1]);
		expect(deps.criar.mock.calls[0][1].link).toBe('accounting/home?pacote=2026-11&filial=1');
		expect(deps.montar.mock.calls[0][2]).toMatchObject({ arquivo: false });
		mockEstado.envio = null; mockEstado.contadores = [];
		await rodar('2026-12-02', { envio: 'AVISO_SINO' });
		expect(deps.criar.mock.calls[2][0]).toBe(1);
		expect(deps.enviar).not.toHaveBeenCalled();
	});
});
