/*
 * Documentos e consultas fiscais do Gerenciador de faturamentos (controllers/financeiro/faturamento_documentos.js e
 * services/financeiro/faturamento_impostos_xml.js), sem banco: leitura do XML da NF-e, campos atualizados (iguais ao
 * desktop, com as correções documentadas), regras de impressão/declaração/e-mail, condição dos filtros da listagem,
 * permissões (403 com o caminho), visibilidade (404), atualização em transação única e auditoria depois dela.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	ehSupervisor: (s) => s === 'S',
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/movimento', () => ({ atualizarFiscalItemFaturamento: jest.fn(async () => ({ affectedRows: 1 })) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({
	condicao: jest.fn(async () => ' AND nf.FILIAL IN (1)'),
	modoNome: jest.fn(async () => 'R'),
	sqlNome: jest.fn(() => 'NOME_SQL'),
	smtpDaEmpresa: jest.fn(async () => ({ erro: 'sem smtp' })),
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const estoque = require('../../services/estoque/movimento');
const docs =require('../../controllers/financeiro/faturamento_documentos');
const xml = require('../../services/financeiro/faturamento_impostos_xml');

const { motivoSemImpressao, motivoSemDeclaracao, motivoSemEmail, montarDeclaracao, documentoEletronico, condicaoListagem, listaEmails } = docs._interno;

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const CHAVE = '41261112345678000199550010000012341000012345';
const XML_NFE = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
 <NFe><infNFe Id="NFe${CHAVE}" versao="4.00">
  <ide><mod>55</mod><serie>1</serie><nNF>1234</nNF><tpNF>1</tpNF></ide>
  <emit><xNome>Empresa &amp; Filhos</xNome></emit>
  <det nItem="1"><prod><cProd>10</cProd></prod><imposto>
   <ICMS><ICMS00><orig>2</orig><CST>00</CST><vBC>100.00</vBC><pICMS>18.00</pICMS><vICMS>18.00</vICMS></ICMS00></ICMS>
   <IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vBC>100.00</vBC><pIPI>5.00</pIPI><vIPI>5.00</vIPI></IPITrib></IPI>
   <PIS><PISAliq><CST>01</CST><vBC>100.00</vBC><pPIS>1.65</pPIS><vPIS>1.65</vPIS></PISAliq></PIS>
   <COFINS><COFINSAliq><CST>01</CST><vBC>100.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>7.60</vCOFINS></COFINSAliq></COFINS>
   <ICMSUFDest><vBCUFDest>100.00</vBCUFDest><pFCPUFDest>2.00</pFCPUFDest><vICMSUFDest>3.00</vICMSUFDest></ICMSUFDest>
  </imposto></det>
  <det nItem="2"><prod><cProd>11</cProd></prod><imposto>
   <ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS>
   <PIS><PISNT><CST>07</CST></PISNT></PIS><COFINS><COFINSNT><CST>07</CST></COFINSNT></COFINS>
  </imposto></det>
  <total><ICMSTot><vBC>100.00</vBC><vICMS>18.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0</vFCP><vBCST>0.00</vBCST><vST>0.00</vST>
   <vFCPST>0</vFCPST><vII>0</vII><vIPI>5.00</vIPI><vIPIDevol>0</vIPIDevol><vPIS>1.65</vPIS><vCOFINS>7.60</vCOFINS><vICMSUFDest>3.00</vICMSUFDest></ICMSTot></total>
  <infAdic><infCpl><![CDATA[Obs <com> tags]]></infCpl></infAdic>
 </infNFe></NFe>
 <protNFe versao="4.00"><infProt><chNFe>${CHAVE}</chNFe><nProt>141260000000001</nProt></infProt></protNFe>
</nfeProc>`;

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	acoes.condicao.mockResolvedValue(' AND nf.FILIAL IN (1)');
	db.query.mockResolvedValue([]);
});

describe('leitura do XML da NF-e', () => {
	test('lê chave do protocolo, número, totais e itens (namespaces, entidades e CDATA)', () => {
		const nfe = xml.extrairNfe(XML_NFE);
		expect(nfe.chave).toBe(CHAVE);
		expect(nfe.autorizada).toBe(true);
		expect(nfe.numero).toBe('1234');
		expect(nfe.emitente).toBe('Empresa & Filhos');
		expect(nfe.totais.vICMS).toBe(18);
		expect(nfe.totais.vICMSUFDest).toBe(3);
		expect(nfe.itens).toHaveLength(2);
		expect(nfe.itens[0]).toMatchObject({ item: 1, icms: { origem: '2', cst: '00', base: 100, aliquota: 18 }, ipi: { enquadramento: '999', cst: '50', aliquota: 5 } });
		expect(nfe.itens[1].icms.csosn).toBe('102');
		expect(nfe.itens[1].ipi).toBeNull();
	});

	test('XML sem o protocolo de autorização não tem chave válida', () => {
		const semProt = XML_NFE.replace(/<protNFe[\s\S]*<\/protNFe>/, '');
		const nfe = xml.extrairNfe(semProt);
		expect(nfe.autorizada).toBe(false);
		expect(nfe.chave_id).toBe(CHAVE);
	});

	test('arquivo malformado ou que não é NF-e lança erro com mensagem para o usuário', () => {
		expect(() => xml.extrairNfe('<a><b></a>')).toThrow('não é um XML válido');
		expect(() => xml.extrairNfe('texto qualquer')).toThrow('não é um XML válido');
		expect(() => xml.extrairNfe('<cteProc><CTe/></cteProc>')).toThrow('não é o XML de uma NF-e');
	});

	test('campos gravados: os mesmos do desktop, com origem/CSOSN no CST e FCP/DIFAL só com ICMSUFDest', () => {
		const { cabecalho, itens } = xml.camposDaAtualizacao(xml.extrairNfe(XML_NFE));
		expect(cabecalho).toMatchObject({ NUMERO_NF: '1234', BASE_ICMS: 100, VALOR_ICMS: 18, VALOR_IPI: 5, PIS_DEST: 1.65, COFINS_DEST: 7.6, VALOR_DIFAL: 3 });
		expect(Object.keys(cabecalho)).toEqual(expect.arrayContaining(['BASE_ICMS_SUB', 'VALOR_ICMS_SUB', 'VALOR_ICMS_DESONERADO', 'BASE_ICMS_MONOFASICO',
			'VALOR_ICMS_MONOFASICO', 'VALOR_II', 'VALOR_IPI_DEVOLVIDO', 'VALOR_FCP', 'VALOR_FCPST']));
		expect(itens[0].produto).toMatchObject({ CST: '200', ALIQ_ICMS: 18, CST_IPI: '50', ENQUADRAMENTO_LEGAL_IPI: '999', ALIQ_VAL_IPI: 5,
			CST_PIS: '01', ALIQ_PIS: 1.65, CST_COFINS: '01', ALIQ_COFINS: 7.6, ALIQ_FCP: 2, INCIDENCIA_DIFAL: 100, VALOR_DIFAL: 3 });
		expect(itens[0].tributos).toMatchObject({ BASE_ICMS: 100, VALOR_ICMS: 18, BASE_IPI: 100, VALOR_IPI: 5, BASE_PIS: 100, BASE_COFINS: 100, BASE_FCP: 100 });
		// Simples (CSOSN) com origem; sem IPI: valores zerados e CST/enquadramento intocados; sem ICMSUFDest: FCP/DIFAL intocados
		expect(itens[1].produto.CST).toBe('0102');
		expect(itens[1].produto).not.toHaveProperty('CST_IPI');
		expect(itens[1].produto).not.toHaveProperty('ALIQ_FCP');
		expect(itens[1].produto.ALIQ_VAL_IPI).toBe(0);
		expect(itens[1].tributos).toMatchObject({ BASE_IPI: 0, VALOR_IPI: 0 });
		expect(itens[1].tributos).not.toHaveProperty('BASE_FCP');
	});
});

describe('regras dos impressos', () => {
	const base = { erro_grav: 'N', tipo_impr: 'PE', origem: 'P', modelo: '00', mod_sintegra: '01', situacao_nfe: 'N', ent_sai: 'S', total_servicos: 0 };

	test('faturamento: só nota sem documento eletrônico, na ordem do desktop', () => {
		expect(motivoSemImpressao(base)).toBe('');
		expect(motivoSemImpressao({ ...base, mod_sintegra: '99' })).toContain('NFS-e');
		expect(motivoSemImpressao({ ...base, erro_grav: 'S' })).toContain('excluído e refeito');
		expect(motivoSemImpressao({ ...base, tipo_impr: 'N' })).toContain('não está configurada para impressão');
		expect(motivoSemImpressao({ ...base, origem: 'T' })).toContain('não é de emissão própria');
		expect(motivoSemImpressao({ ...base, modelo: '55', tipo_impr: 'DN', situacao_nfe: 'A' })).toContain('DANFE continua sendo impresso pelo SAX desktop');
		expect(motivoSemImpressao({ ...base, modelo: '55', situacao_nfe: 'R' })).toContain('rejeitada');
		expect(documentoEletronico({ modelo: '65' })).toBe('NFC-e');
	});

	test('declaração: saída com serviços', () => {
		expect(motivoSemDeclaracao({ ...base, total_servicos: 10 })).toBe('');
		expect(motivoSemDeclaracao({ ...base, total_servicos: 0 })).toContain('valor total de serviços');
		expect(motivoSemDeclaracao({ ...base, ent_sai: 'E', total_servicos: 10 })).toContain('saída');
	});

	test('e-mail do faturamento: só sem documento eletrônico e de série própria', () => {
		expect(motivoSemEmail(base)).toBe('');
		expect(motivoSemEmail({ ...base, modelo: '55' })).toContain('Enviar a NF-e por e-mail');
		expect(motivoSemEmail({ ...base, origem: 'T' })).toContain('série própria');
	});

	test('texto da declaração com os campos do cliente e da empresa', () => {
		const t = montarDeclaracao({ forma: 'M', texto: 'Eu, »A1[000] (»A8), declaro a "»B4[000]" em »C5[000] \\ »Z9' }, {
			cliente: { nome: 'Cliente Teste', cpf: '123' }, empresa: { razao_social: 'Empresa X' }, dataEmissao: '2026-03-05',
		});
		expect(t).toBe('Eu, Cliente Teste (123), declaro a "Empresa X" em 5 de março de 2026. \\ »Z9');
	});

	test('lista de e-mails sem repetição', () => {
		expect(listaEmails('a@b.com; a@b.com, c=d.com')).toEqual(['a@b.com', 'c@d.com']);
	});
});

describe('condição dos filtros da listagem', () => {
	test('filtros principais entram na condição com valores escapados', async () => {
		const { sql } = await condicaoListagem({ userId: 1, query: { texto: "Ana", data_inicial: '2026-01-01', data_final: '2026-01-31', filial: '1', serie: '3', situacao_nfe: 'A,X', ent_sai: 'S', vendedor: '4,5' } });
		expect(sql).toContain('nf.FILIAL IN (1)');
		expect(sql).toContain("LIKE '%Ana%'");
		expect(sql).toContain("DATE(cad_nf.DATA_SAIDA_ENTRADA) >= '2026-01-01'");
		expect(sql).toContain('cad_nf.FILIAL = 1');
		expect(sql).toContain('cad_nf.SERIE = 3');
		expect(sql).toContain("cad_nf.SITUACAO_NFE IN ('A')");
		expect(sql).toContain("tx.ENT_SAI = 'S'");
		expect(sql).toContain('cad_nf.VEND1 IN (4, 5)');
	});

	test('empresa não liberada: 403; filtro avançado inválido: 422', async () => {
		filiais.liberada.mockResolvedValue(false);
		expect((await condicaoListagem({ query: { filial: '9' } })).erro.status).toBe(403);
		filiais.liberada.mockResolvedValue(true);
		expect((await condicaoListagem({ query: { avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":1}]}' } })).erro.status).toBe(422);
	});
});

describe('rotas', () => {
	const notaPropria = { codigo: 7, filial: 1, serie: 3, numero: 55, cli_for: 'C', codigo_cli_for: 9, erro_grav: 'N', tipo_impr: 'PE', origem: 'P', modelo: '00', mod_sintegra: '01', situacao_nfe: 'N', ent_sai: 'S', impresso: 'N', serie_nome: 'U' };

	test('sem a permissão responde 403 com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await docs.documento({ params: { id: '7', tipo: 'faturamento' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('033 - Gerenciador de faturamentos');
		expect(res.corpo.message).toContain('033.02');
		const r2 = resposta();
		await docs.impostosXml({ body: { arquivos: [] }, query: {}, userId: 1 }, r2);
		expect(r2.statusCode).toBe(403);
		expect(r2.corpo.message).toContain('033.44');
	});

	test('nota fora da visibilidade: 404; documento eletrônico: 422; verificar devolve pode', async () => {
		const res = resposta();
		await docs.documento({ params: { id: '7', tipo: 'faturamento' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(404);

		db.query.mockResolvedValue([{ ...notaPropria, modelo: '55', tipo_impr: 'DN', situacao_nfe: 'A' }]);
		const r2 = resposta();
		await docs.documento({ params: { id: '7', tipo: 'faturamento' }, query: {}, userId: 1 }, r2);
		expect(r2.statusCode).toBe(422);
		expect(r2.corpo.message).toContain('SAX desktop');

		db.query.mockResolvedValue([notaPropria]);
		const r3 = resposta();
		await docs.documento({ params: { id: '7', tipo: 'faturamento' }, query: { verificar: '1' }, userId: 1 }, r3);
		expect(r3.corpo).toMatchObject({ pode: true, reimpressao: false });
		// A condição de visibilidade do Gerenciador entra na leitura da nota
		expect(db.query.mock.calls[0][0]).toContain('nf.FILIAL IN (1)');
	});

	test('declaração sem o texto configurado na empresa: 422', async () => {
		db.query.mockImplementation(async (sql) => (sql.includes('CONFIG_DECLAR') ? [{ texto: '', forma: 'H' }] : [{ ...notaPropria, total_servicos: 50 }]));
		const res = resposta();
		await docs.documento({ params: { id: '7', tipo: 'declaracao' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('texto da declaração');
	});

	test('e-mail do faturamento valida destinatários e o PDF antes de enviar', async () => {
		db.query.mockResolvedValue([notaPropria]);
		const res = resposta();
		await docs.email({ params: { id: '7' }, body: { para: 'invalido', pdf: '' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.join(' ')).toContain('E-mail inválido');
		expect(res.corpo.erros.join(' ')).toContain('PDF');
		const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]).toString('base64');
		const r2 = resposta();
		await docs.email({ params: { id: '7' }, body: { para: 'a@b.com', pdf }, query: {}, userId: 1 }, r2);
		expect(r2.statusCode).toBe(422);
		expect(r2.corpo.message).toBe('sem smtp');
	});

	test('informações fiscais: somente_total conta itens e notas', async () => {
		db.query.mockResolvedValue([{ total: 12, notas: 3 }]);
		const res = resposta();
		await docs.informacoesFiscais({ query: { somente_total: '1', ent_sai: 'S' }, userId: 1 }, res);
		expect(res.corpo).toEqual({ total: 12, notas: 3 });
		expect(db.query.mock.calls[0][0]).toContain('UNION ALL');
		expect(db.query.mock.calls[0][0]).toContain('class_fiscal');
	});

	test('impostos via XML: resumo por arquivo, gravação numa transação e log só depois', async () => {
		const outra = XML_NFE.replace(new RegExp(CHAVE, 'g'), CHAVE.replace(/5$/, '6'));
		const gravacoes = [];
		db.query.mockImplementation(async (sql, opcoes = {}) => {
			if (/^\s*UPDATE/.test(sql)) { gravacoes.push({ sql, tx: opcoes.transaction }); return [{ affectedRows: 1 }]; }
			if (sql.includes('IN (:chaves)')) return [{ ...notaPropria, chave_nfe: CHAVE }];
			if (sql.includes('FOR UPDATE')) return [{ NUMERO_NF: '55', BASE_ICMS: '0.00', VALOR_ICMS: '0.00' }];
			return [];
		});
		const res = resposta();
		await docs.impostosXml({ userId: 1, query: {}, body: { arquivos: [
			{ nome: 'a.xml', conteudo: XML_NFE },
			{ nome: 'a-copia.xml', conteudo: XML_NFE },
			{ nome: 'b.xml', conteudo: outra },
			{ nome: 'ruim.xml', conteudo: '<x>' },
		] } }, res);
		expect(res.statusCode).toBe(200);
		const sit = Object.fromEntries(res.corpo.resumo.map((l) => [l.arquivo, l.situacao]));
		expect(sit).toEqual({ 'a.xml': 'atualizada', 'a-copia.xml': 'repetido', 'b.xml': 'nao_encontrada', 'ruim.xml': 'invalido' });
		expect(res.corpo.atualizadas).toBe(1);
		expect(db.transaction).toHaveBeenCalledTimes(1);
		// cad_nf + 2 itens × mvto_tributos aqui; os 2 itens de mvto_produtos pela rotina única de estoque, todos na transação
		expect(gravacoes).toHaveLength(3);
		expect(gravacoes.every((g) => g.tx && g.tx.id === 'tx')).toBe(true);
		expect(gravacoes[0].sql).toContain('cad_nf SET');
		expect(gravacoes.some((g) => /mvto_produtos/.test(g.sql))).toBe(false);
		expect(estoque.atualizarFiscalItemFaturamento).toHaveBeenCalledTimes(2);
		expect(estoque.atualizarFiscalItemFaturamento.mock.calls.every(([d, o]) => d.faturamento === 7 && o.transaction.id === 'tx')).toBe(true);
		expect(gravacoes.every((g) => !/ESTOQUE|QUANTIDADE/.test(g.sql.split('WHERE')[0]))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_nf', acao: 'A', registroId: 7 });
		expect(auditoria.registrar.mock.calls[0][1].depois.VALOR_ICMS).toBe('18.00');
	});

	test('impostos via XML: erro na gravação desfaz tudo e não grava log', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		db.query.mockImplementation(async (sql) => {
			if (/^\s*UPDATE/.test(sql)) throw new Error('falhou');
			if (sql.includes('IN (:chaves)')) return [{ ...notaPropria, chave_nfe: CHAVE }];
			return [{}];
		});
		const res = resposta();
		await docs.impostosXml({ userId: 1, query: {}, body: { arquivos: [{ nome: 'a.xml', conteudo: XML_NFE }] } }, res);
		expect(res.statusCode).toBe(500);
		expect(res.corpo.message).toContain('Nenhuma nota foi alterada');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('impostos via XML com simular=1 só localiza', async () => {
		db.query.mockImplementation(async (sql) => (sql.includes('IN (:chaves)') ? [{ ...notaPropria, chave_nfe: CHAVE }] : []));
		const res = resposta();
		await docs.impostosXml({ userId: 1, query: { simular: '1' }, body: { arquivos: [{ nome: 'a.xml', conteudo: XML_NFE }] } }, res);
		expect(res.corpo.resumo[0].situacao).toBe('encontrada');
		expect(db.transaction).not.toHaveBeenCalled();
	});
});
