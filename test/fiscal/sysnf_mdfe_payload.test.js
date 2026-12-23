/*
 * Corpo de emissão do MDF-e para o SysNF (services/fiscal/sysnf/mdfe_payload.js) e exigências da SEFAZ (mdfe_cadastro/exigencias.js):
 * funções puras, sem banco. Carga própria com NF-e, prestador com CT-e (infPag, parcelas e conta), carga fracionada, seguros da
 * tabela e das colunas antigas, vale-pedágio, reboque, unidade do peso, chave de acesso e pendências.
 * Rodar: npx jest test/fiscal/sysnf_mdfe_payload
 */
const p = require('../../services/fiscal/sysnf/mdfe_payload');
const x = require('../../services/vendas/mdfe_cadastro/exigencias');
const { dadosBancarios } = require('../../services/vendas/mdfe_cadastro/pagamento');

const NFE = (n) => `41261211222333000181550010000${String(n).padStart(5, '0')}1123456780`;
const CTE = (n) => `41261211222333000181570010000${String(n).padStart(5, '0')}1123456780`;
const CNPJ = '11.222.333/0001-81';
const CPF = '529.982.247-25';

const mdfe = (extra = {}) => ({
	codigo: 9, filial: 1, serie: 26, numero_mdfe: 77, modelo_serie: '58', origem_serie: 'P', emissao_serie: 1, erro_grav: 'N',
	tipo_transporte: '1', tipo_emitente: '2', tipo_transportador: '2', uf_carregamento: 'PR', municipio_carregamento: 4113700, uf_descarregamento: 'SP', municipio_descarregamento: 3550308,
	info_rodo_rntrc: '45879012', info_rodo_tipo_rodado: '03', info_rodo_tipo_carroceria: '02', veiculo_placa: 'ABC-1D23', veiculo_uf: 'PR', veiculo_tara: 7500, veiculo_peso_kg: '14000.00',
	veiculo_renavan: '123456789', veiculo_pertence_emissor: 'S', possui_reboque: '0', total_unidade: '01', total_peso_bruto: '820.50', total_valor_total_carga: '1500.55',
	nome_produto_predominante: 'Fios e cabos elétricos', tipo_carga_produto_predominante: '05', ncm_produto_predominante: '', responsavel_seguro: '1', cpf_cnpj_contratante: '', ...extra,
});
const dados = (m = {}, extra = {}) => ({
	mdfe: mdfe(m),
	empresa: { CNPJ, INSCRICAO: '901.23456-63', RAZAO_SOCIAL: 'Exemplo Transportes Ltda', NOME_FANTASIA: 'Exemplo', ENDERECO: 'Rua A', NUMERO: '10', BAIRRO: 'Centro', CEP: '86010-000', COD_CIDADE_IBGE: 4113700, ESTADO: 'PR', TELEFONE: '(43)3333-4444' },
	ambiente: 'homologacao', municipios: { empresa: 'LONDRINA', carregamento: 'LONDRINA', descarregamento: 'SÃO PAULO' }, descarga: [],
	condutores: [{ nome: 'Marcos Antunes', cpf: CPF }], ciots: [], trajeto: [], seguros: [], pagamentos: [],
	documentos: [{ tipo: 'NFE', codigo: 0, chave: NFE(1) }, { tipo: 'NFE', codigo: 0, chave: NFE(2) }],
	agora: new Date('2026-12-22T13:30:00Z'), ...extra,
});
/** Prestador de serviço (tpEmit 1) com um CT-e próprio parcelado, CIOT, NCM, CEP e seguro: nada falta. */
const lotacao = (m = {}, extra = {}) => dados({
	tipo_emitente: '1', tipo_transportador: '1', ncm_produto_predominante: '85444900', cep_carregamento: '86010-000', cep_descarregamento: '01001-000',
	cpf_cnpj_contratante: '26.303.177/0001-50', nome_contratante: 'Construtora Ipê', ...m,
}, {
	documentos: [{ tipo: 'CTE', codigo: 12, chave: CTE(7) }], ciots: [{ numero: '123456789012', documento: CNPJ }],
	seguros: [{ nome: 'Seguradora Exemplo de Cargas e Transportes', cnpj: CNPJ, apolice: 'AP-1', averbacao: 'AV-1', responsavel: CPF }],
	pagamentos: [{ id: 12, numero: 7, total: 890, pagador: null, banco: { codBanco: '756', codAgencia: '4321' }, parcelas: [{ parcela: 1, vencimento: '2027-01-10', valor: 445 }, { parcela: 2, vencimento: '2027-02-10', valor: 445 }] }],
	...extra,
});

describe('pagamento informado no MDF-e', () => {
	const aPrazo = (extra = {}) => ({
		responsavel_nome: 'Exemplo São João', responsavel_documento: '11222333000181', valor_contrato: 1000, forma: 'A_PRAZO', valor_adiantamento: 200, antecipa_adiantamento: true, antecipacao_parcelas: 'NAO_PERMITE', alto_desempenho: true,
		recebimento: 'PIX', banco: null, agencia: null, chave_pix: '+5543999998888', cnpj_instituicao: null, componentes: [{ tipo: 'FRETE', valor: 899.9, descricao: null }, { tipo: 'OUTROS', valor: 100.1, descricao: 'Descarga' }],
		parcelas: [{ numero: 1, vencimento: '2027-01-10', valor: 400 }, { numero: 12, vencimento: '2027-02-10', valor: 400 }], ...extra,
	});
	const infPag = (d) => p.montarCorpo(d).corpo.infModal.rodo.infANTT.infPag;

	test('usa só o do MDF-e, na ordem das tags do XSD', () => {
		const d = lotacao({}, { pagamentosMdfe: [aPrazo()] });
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.origemPagamento(d)).toBe('MDFE');
		expect(infPag(d)).toEqual([{
			xNome: 'Exemplo Sao Joao', CNPJ: '11222333000181', Comp: [{ tpComp: '04', vComp: 899.9 }, { tpComp: '99', vComp: 100.1, xComp: 'Descarga' }], vContrato: 1000, indAltoDesemp: '1', indPag: '1', vAdiant: 200, indAntecipaAdiant: '1',
			infPrazo: [{ nParcela: '001', dVenc: '2027-01-10', vParcela: 400 }, { nParcela: '012', dVenc: '2027-02-10', vParcela: 400 }], tpAntecip: '0', infBanc: { PIX: '+5543999998888' },
		}]);
		expect(Object.keys(infPag(d)[0])).toEqual(['xNome', 'CNPJ', 'Comp', 'vContrato', 'indAltoDesemp', 'indPag', 'vAdiant', 'indAntecipaAdiant', 'infPrazo', 'tpAntecip', 'infBanc']);
	});

	test('à vista não leva nada do prazo; conta e instituição vão sozinhas em infBanc', () => {
		const aVista = { forma: 'A_VISTA', valor_adiantamento: null, antecipa_adiantamento: false, antecipacao_parcelas: null, alto_desempenho: false, parcelas: [], chave_pix: null };
		const d = lotacao({}, { pagamentosMdfe: [aPrazo({ ...aVista, recebimento: 'CONTA_BANCARIA', banco: '756', agencia: '4321' }), aPrazo({ ...aVista, recebimento: 'INSTITUICAO_PAGAMENTO', cnpj_instituicao: '11222333000181' })] });
		const [conta, instituicao] = infPag(d);
		expect(Object.keys(conta)).toEqual(['xNome', 'CNPJ', 'Comp', 'vContrato', 'indPag', 'infBanc']);
		expect(conta).toMatchObject({ indPag: '0', infBanc: { codBanco: '756', codAgencia: '4321' } });
		expect(instituicao.infBanc).toEqual({ CNPJIPEF: '11222333000181' });
	});

	test('satisfaz a 302 com uma NF-e em veículo de terceiro, e a conta que falta no CT-e deixa de importar', () => {
		const m = { tipo_emitente: '2', veiculo_pertence_emissor: 'N', veiculo_pertence_emissor_cpfcnpj: CNPJ, veiculo_pertence_emissor_razao: 'Transportes X', veiculo_pertence_emissor_rntrc: '51230987' };
		const nota = { documentos: [{ tipo: 'NFE', codigo: 0, chave: NFE(1) }], pagamentos: [] };
		expect(p.conferirDados(lotacao(m, nota))).toEqual([expect.stringMatching(/302/)]);
		expect(p.origemPagamento(lotacao(m, nota))).toBeNull();
		expect(p.conferirDados(lotacao(m, { ...nota, pagamentosMdfe: [aPrazo()] }))).toEqual([]);
		const semConta = [{ numero: 7, total: 890, banco: null, parcelas: [{ parcela: 1, vencimento: '2027-01-10', valor: 890 }] }];
		expect(p.origemPagamento(lotacao({}, { pagamentos: semConta }))).toBeNull();
		expect(p.conferirDados(lotacao({}, { pagamentos: semConta, pagamentosMdfe: [aPrazo()] }))).toEqual([]);
		expect(p.origemPagamento(lotacao())).toBe('CTE');
	});

	test('gravado com a soma errada (fora do MaestriaTech) é pendência', () => {
		expect(p.conferirDados(lotacao({}, { pagamentosMdfe: [aPrazo({ valor_contrato: 1001 })] }))).toEqual([expect.stringMatching(/soma dos componentes/), expect.stringMatching(/adiantamento/)]);
	});
});

describe('exigências da SEFAZ (condição comum)', () => {
	const base = { modal: '1', emitente: '2', transportador: '1', veiculo_proprio: true, documentos: 1, ciots: 0, ncm: '' };
	test.each([
		['carga própria em veículo próprio', {}, false],
		['carga própria em veículo de terceiro (tpTransp vai no XML)', { veiculo_proprio: false }, true],
		['prestador de serviço', { emitente: '1' }, true],
		['CT-e globalizado', { emitente: '3' }, true],
		['modal 7 antigo vale como rodoviário', { emitente: '1', modal: '7' }, true],
		['outro modal', { emitente: '1', modal: '2' }, false],
	])('%s', (nome, extra, esperado) => { expect(x.transporteParaTerceiros({ ...base, ...extra })).toBe(esperado); });

	test('NCM e pagamento só com um único documento; CIOT com qualquer quantidade', () => {
		const e = { ...base, emitente: '1' };
		expect(x.conferirCiotNcm(e)).toEqual([expect.stringMatching(/684/), expect.stringMatching(/301/)]);
		expect(x.conferirCiotNcm({ ...e, documentos: 2 })).toEqual([expect.stringMatching(/684/)]);
		expect(x.conferirPagamento(e, [])).toEqual([expect.stringMatching(/302/)]);
		expect(x.conferirPagamento({ ...e, documentos: 2 }, [])).toEqual([]);
		expect(x.conferirCiotNcm(base)).toEqual([]);
		expect(x.conferirPagamento(base, [])).toEqual([]);
	});

	test('conta sem banco e agência impede só com um único documento; com mais, avisa (chamado 52365)', () => {
		const pg = [{ numero: 7, parcelas: [{}], banco: null }];
		const e = { ...base, emitente: '1' };
		expect(x.conferirPagamento({ ...e, documentos: 1 }, pg)).toEqual([expect.stringMatching(/CT-e 7 está sem banco e agência/)]);
		expect(x.avisosPagamento({ ...e, documentos: 1 }, pg)).toEqual([]);
		expect(x.conferirPagamento({ ...e, documentos: 3 }, pg)).toEqual([]);
		expect(x.avisosPagamento({ ...e, documentos: 3 }, pg)).toEqual([expect.stringMatching(/CT-e 7 não será enviado/)]);
	});

	test('dados bancários: sem o dígito, banco com 3 a 5 números e agência com até 10', () => {
		expect(dadosBancarios('756-0', '4321-7')).toEqual({ codBanco: '756', codAgencia: '4321' });
		expect(dadosBancarios('1', '0001')).toEqual({ codBanco: '001', codAgencia: '0001' });
		expect(dadosBancarios('000-0', '1')).toBeNull();
		expect(dadosBancarios('756', '')).toBeNull();
		expect(dadosBancarios('123456', '1')).toBeNull();
	});
});

describe('corpo', () => {
	test('carga própria com duas NF-e: sem tpTransp, CIOT, pagamento nem lotação', () => {
		const d = dados();
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.avisos(d)).toEqual([]);
		expect(p.montarCorpo(d).corpo).toEqual({
			empresa_cnpj: '11222333000181', ambiente: 'homologacao', numero: '77', serie: '26', data_emissao: '2026-12-22T10:30:00-03:00',
			ide: { tpEmit: '2', UFIni: 'PR', UFFim: 'SP', infMunCarrega: [{ cMunCarrega: '4113700', xMunCarrega: 'LONDRINA' }] },
			emit: { IE: '9012345663', xNome: 'Exemplo Transportes Ltda', xFant: 'Exemplo', enderEmit: { xLgr: 'Rua A', nro: '10', xBairro: 'Centro', cMun: '4113700', xMun: 'LONDRINA', CEP: '86010000', UF: 'PR', fone: '4333334444' } },
			infModal: { rodo: {
				infANTT: { RNTRC: '45879012' },
				veicTracao: { cInt: '1', placa: 'ABC1D23', RENAVAM: '123456789', tara: '7500', capKG: '14000', condutor: [{ xNome: 'Marcos Antunes', CPF: '52998224725' }], tpRod: '03', tpCar: '02', UF: 'PR' },
			} },
			infDoc: { infMunDescarga: [{ cMunDescarga: '3550308', xMunDescarga: 'SAO PAULO', infNFe: [{ chNFe: NFE(1) }, { chNFe: NFE(2) }] }] },
			prodPred: { tpCarga: '05', xProd: 'Fios e cabos eletricos' },
			tot: { qNFe: '2', vCarga: 1500.55, cUnid: '01', qCarga: 820.5 },
		});
	});

	test('carga própria com um só documento: não exige nada', () => {
		const d = dados({}, { documentos: [{ tipo: 'NFE', codigo: 0, chave: NFE(1) }] });
		expect(p.conferirDados(d)).toEqual([]);
	});

	test('prestador com um CT-e: CIOT, contratante, pagamento a prazo com banco, NCM, lotação e seguro', () => {
		const d = lotacao();
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.avisos(d)).toEqual([]);
		const { corpo } = p.montarCorpo(d);
		expect(corpo.infModal.rodo.infANTT).toEqual({
			RNTRC: '45879012', infCIOT: [{ CIOT: '123456789012', CNPJ: '11222333000181' }], infContratante: [{ xNome: 'Construtora Ipe', CNPJ: '26303177000150' }],
			infPag: [{
				xNome: 'Exemplo Transportes Ltda', CNPJ: '11222333000181', Comp: [{ tpComp: '04', vComp: 890, xComp: 'Frete principal' }], vContrato: 890, indPag: '1',
				infPrazo: [{ nParcela: '001', dVenc: '2027-01-10', vParcela: 445 }, { nParcela: '002', dVenc: '2027-02-10', vParcela: 445 }], infBanc: { codBanco: '756', codAgencia: '4321' },
			}],
		});
		expect(corpo.prodPred).toEqual({ tpCarga: '05', xProd: 'Fios e cabos eletricos', NCM: '85444900', infLotacao: { infLocalCarrega: { CEP: '86010000' }, infLocalDescarrega: { CEP: '01001000' } } });
		expect(corpo.tot).toMatchObject({ qCTe: '1' });
		expect(corpo.tot).not.toHaveProperty('qNFe');
		expect(corpo.seg).toEqual([{ infResp: { respSeg: '1', CPF: '52998224725' }, infSeg: { xSeg: 'Seguradora Exemplo de Cargas e', CNPJ: '11222333000181' }, nApol: 'AP-1', nAver: ['AV-1'] }]);
	});

	test('pagamento à vista (nenhuma parcela depois de hoje) vai sem as parcelas; o pagador do CT-e tem prioridade', () => {
		const d = lotacao();
		d.pagamentos[0].parcelas = [{ parcela: 1, vencimento: '2026-12-22', valor: 890 }];
		d.pagamentos[0].pagador = { nome: 'Pagador Exemplo', documento: CPF };
		const [pag] = p.montarCorpo(d).corpo.infModal.rodo.infANTT.infPag;
		expect(pag).toMatchObject({ xNome: 'Pagador Exemplo', CPF: '52998224725', indPag: '0' });
		expect(pag).not.toHaveProperty('infPrazo');
	});

	test('lotação sem CIOT, NCM, parcelas e CEP: as três pendências juntas; o que é facultativo vira aviso', () => {
		const d = lotacao({ ncm_produto_predominante: '', cep_carregamento: '', cpf_cnpj_contratante: '' }, { ciots: [], pagamentos: [], seguros: [] });
		expect(p.conferirDados(d)).toEqual([expect.stringMatching(/684/), expect.stringMatching(/301/), expect.stringMatching(/302/)]);
		expect(p.avisos(d)).toEqual([expect.stringMatching(/303 e 304/), expect.stringMatching(/seguro/), expect.stringMatching(/CEP/), expect.stringMatching(/contratante/)]);
	});

	test('veículo de terceiro: tpTransp e proprietário (IE ISENTO vai com a UF); sem RNTRC é pendência', () => {
		const m = {
			veiculo_pertence_emissor: 'N', veiculo_pertence_emissor_razao: 'Transportes X', veiculo_pertence_emissor_cpfcnpj: CNPJ, veiculo_pertence_emissor_inscricao: 'ISENTO',
			veiculo_pertence_emissor_rntrc: '00000000', veiculo_pertence_emissor_uf_veiculo: 'PR', veiculo_pertence_emissor_tipo_proprietario: '1',
		};
		expect(p.conferirDados(dados(m))).toEqual([expect.stringMatching(/RNTRC do proprietário do veículo/), expect.stringMatching(/684/)]);
		const { corpo } = p.montarCorpo(dados({ ...m, veiculo_pertence_emissor_rntrc: '12345678' }, { ciots: [{ numero: '123456789012', documento: CPF }] }));
		expect(corpo.ide.tpTransp).toBe('2');
		expect(corpo.infModal.rodo.veicTracao.prop).toEqual({ CNPJ: '11222333000181', RNTRC: '12345678', xNome: 'Transportes X', IE: 'ISENTO', UF: 'PR', tpProp: '1' });
	});

	test('todos os condutores, percurso, reboque com a capacidade, lacre, porto e dados adicionais', () => {
		const { corpo } = p.montarCorpo(dados({
			possui_reboque: '1', reboque_placa: 'XYZ-9A88', reboque_uf: 'SC', reboque_tara: 3200, reboque_capacidade: 27000, reboque_tipo_carroceria: '01', reboque_renavan: '', reboque_proprietario: 'SIM',
			numero_lacre: 'L-55', info_rodo_codigo_agen_porto: 'P1', dados1: 'Um', dados3: 'Três',
		}, { condutores: [{ nome: 'Ana Lima', cpf: CPF }, { nome: 'Bia Souza', cpf: '084.025.637-08' }], trajeto: ['PR', 'SP'] }));
		expect(corpo.infModal.rodo.veicTracao.condutor).toHaveLength(2);
		expect(corpo.infModal.rodo.veicReboque).toEqual([{ cInt: '1', placa: 'XYZ9A88', tara: '3200', capKG: '27000', tpCar: '01', UF: 'SC' }]);
		expect(corpo.infModal.rodo.codAgPorto).toBe('P1');
		expect(corpo.ide.infPercurso).toEqual([{ UFPer: 'PR' }, { UFPer: 'SP' }]);
		expect(corpo.lacres).toEqual([{ nLacre: 'L-55' }]);
		expect(corpo.infAdic).toEqual({ infCpl: 'Um; Tres' });
	});

	test('vale-pedágio só com o CNPJ do fornecedor; sem tpValePed (o cadastro não tem a informação)', () => {
		const m = { vale_padagio_cnpj_fornecedor: '11222333000181', vale_padagio_resp_pagamento: CPF, vale_padagio_numero_comprovante: 4455, vale_padagio_valor: '87.50', quantidade_eixos_veiculo: '06' };
		expect(p.montarCorpo(dados(m)).corpo.infModal.rodo.infANTT.valePed).toEqual({
			disp: [{ CNPJForn: '11222333000181', CPFPg: '52998224725', nCompra: '4455', vValePed: 87.5 }], categCombVeic: '06',
		});
		expect(p.montarCorpo(dados({ ...m, vale_padagio_cnpj_fornecedor: '00000000000000' })).corpo.infModal.rodo.infANTT).not.toHaveProperty('valePed');
	});

	test('seguro das colunas antigas só quando a tabela está vazia; o responsável "N" vale como emitente', () => {
		const m = { responsavel_seguro: 'N', seguro_seguradora: 'Seguradora Antiga', seguro_cpfncpj: CNPJ, seguro_apolice: '99', seguro_averbacao: '' };
		expect(p.montarCorpo(dados(m)).corpo.seg).toEqual([{ infResp: { respSeg: '1' }, infSeg: { xSeg: 'Seguradora Antiga', CNPJ: '11222333000181' }, nApol: '99' }]);
		const nova = [{ nome: 'Nova', cnpj: CNPJ, apolice: '1', averbacao: '2' }, { nome: 'Outra', cnpj: CNPJ, apolice: '3', averbacao: '4' }];
		expect(p.montarCorpo(dados({ ...m, responsavel_seguro: '2' }, { seguros: nova })).corpo.seg.map((s) => [s.infResp.respSeg, s.infSeg.xSeg])).toEqual([['2', 'Nova'], ['2', 'Outra']]);
	});

	test('empresa isenta de IE: a tag não vai (o leiaute só aceita números)', () => {
		const d = dados(); d.empresa.INSCRICAO = 'ISENTO';
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.montarCorpo(d).corpo.emit).not.toHaveProperty('IE');
	});
});

describe('carga fracionada', () => {
	const descarga = [{ ibge: 3550308, nome: 'SÃO PAULO' }, { ibge: 3509502, nome: 'CAMPINAS' }];
	const docs = (a, b) => [{ tipo: 'NFE', chave: NFE(1), municipio_destino: a }, { tipo: 'NFE', chave: NFE(2), municipio_destino: b }];

	test('cada documento na cidade do destinatário', () => {
		const d = dados({ carga_fracionada: 'S', tipo_carga_produto_predominante: '01' }, { descarga, documentos: docs(3509502, 3550308) });
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.montarCorpo(d).corpo.infDoc.infMunDescarga).toEqual([
			{ cMunDescarga: '3550308', xMunDescarga: 'SAO PAULO', infNFe: [{ chNFe: NFE(2) }] }, { cMunDescarga: '3509502', xMunDescarga: 'CAMPINAS', infNFe: [{ chNFe: NFE(1) }] },
		]);
	});

	test('cidade fora da lista, documento sem cidade conhecida e cidade sem documento são pendências', () => {
		const confere = (a, b) => p.conferirDados(dados({ carga_fracionada: 'S' }, { descarga, documentos: docs(a, b) }));
		expect(confere(3509502, 4113700)).toEqual([expect.stringMatching(/não está nas cidades de descarregamento/)]);
		expect(confere(3509502, 0)).toEqual([expect.stringMatching(/não tem a cidade do destinatário/)]);
		expect(confere(3509502, 3509502)).toEqual([expect.stringMatching(/SÃO PAULO não tem nenhum documento/)]);
	});

	test('com uma cidade só, tudo vai nela', () => {
		const d = dados({ carga_fracionada: 'S' }, { descarga: [descarga[0]], documentos: docs(1, 2) });
		expect(p.montarCorpo(d).corpo.infDoc.infMunDescarga[0].infNFe).toHaveLength(2);
	});
});

describe('pendências', () => {
	test.each([
		['modal aéreo', { tipo_transporte: '2' }, /Só o modal rodoviário/],
		['unidade M3', { total_unidade: '00' }, /"M3" não é aceita/],
		['unidade Outros', { total_unidade: '06' }, /"Outros" não é aceita/],
		['série de terceiros', { origem_serie: 'T' }, /não é de emissão própria/],
		['série acima de 999', { serie: 1200 }, /1 a 999/],
		['gravado com erro', { erro_grav: 'S' }, /gravado com erro/],
		['capacidade acima do leiaute', { veiculo_peso_kg: 1000000 }, /passa de 999\.999/],
		['NCM incompleto', { ncm_produto_predominante: '8544' }, /8 dígitos/],
	])('%s', (nome, m, texto) => { expect(p.conferirDados(dados(m))).toEqual([expect.stringMatching(texto)]); });

	test('modal 7 (antigo) e tonelada são aceitos', () => {
		const d = dados({ tipo_transporte: '7', total_unidade: '02' });
		expect(p.conferirDados(d)).toEqual([]);
		expect(p.montarCorpo(d).corpo.tot.cUnid).toBe('02');
		expect(p.montarCorpo(d).corpo.ide).not.toHaveProperty('modal'); // o SysNF preenche 1 e recusa 7
	});

	test('seguradora sem CNPJ e apólice maior que o leiaute; tipo de documento diferente do emitente', () => {
		const d = dados({}, { seguros: [{ nome: 'Seg', cnpj: '', apolice: '123456789012345678901', averbacao: '' }], documentos: [{ tipo: 'CTE', chave: CTE(1) }, { tipo: 'NFE', chave: NFE(1) }] });
		expect(p.conferirDados(d)).toEqual([expect.stringMatching(/só pode ter NF-e/), expect.stringMatching(/CNPJ inválido/), expect.stringMatching(/apólice .* 20/)]);
	});
});

test('chave de acesso: UF, mês, CNPJ, modelo 58, código da série, número, emissão normal, código e dígito', () => {
	const { corpo } = p.montarCorpo(dados());
	const chave = p.montarChave(corpo, '00012345');
	expect(chave).toMatch(/^4126121122233300018158026000000077100012345\d$/);
	const pesos = [...chave.slice(0, 43)].reverse().reduce((s, c, i) => s + Number(c) * (2 + (i % 8)), 0);
	expect(Number(chave[43])).toBe(pesos % 11 < 2 ? 0 : 11 - (pesos % 11));
});
