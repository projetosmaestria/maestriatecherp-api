const { limparTexto, arredondar5 } = require('./nfse_dps');
const { cpfValido, cnpjValido } = require('./nfe_payload');
const { limpar, documento, dataHoraBrasilia } = require('./cte_payload');
const exigencias = require('../../vendas/mdfe_cadastro/exigencias');
const pagamentoFrete = require('../../vendas/mdfe_cadastro/pagamento_frete');
const { UNIDADES_PESO, TIPOS_CARGA, CARROCERIAS, RODADOS, EIXOS } = require('../../vendas/mdfe_cadastro/tabelas');

/*
 * Corpo de emissão do MDF-e (modelo 58, leiaute 3.00, só modal rodoviário) para o SysNF (POST /api/v1/mdfe/emitir), montado a
 * partir de cad_mdfe e das tabelas filhas como o ADDMDFe do desktop (VENDAS/NFe.pas). Funções puras: os dados chegam já lidos
 * do banco (mdfe.js, carregarDados), com as colunas de cad_mdfe em minúsculas. O corpo espelha o XML (chaves = nomes das tags;
 * o SysNF põe na ordem do XSD e preenche cUF, mod, serie, nMDF, cDV, modal, dhEmi, tpEmis, tpAmb, procEmi, verProc, emit/CNPJ,
 * versaoModal, infRespTec e o QR Code).
 *
 * Diferenças em relação ao desktop (correções; a lista completa está em docs/mdfe/01_levantamento_emissao.md):
 *   - todos os condutores (o desktop mandava só o primeiro);
 *   - RENAVAM, lacre e unidades de transporte/carga só com dado real (o desktop completava com valores fixos);
 *   - capKG do reboque com a capacidade do cadastro (o desktop mandava 0);
 *   - totais de NF-e e CT-e contados pelos documentos enviados;
 *   - unidade do peso fora de KG e TON recusada (o leiaute só tem as duas);
 *   - infLotacao só com um único documento e com os dois CEP;
 *   - infPag com o pagamento informado no MDF-e, quando há (o desktop só conhece o das parcelas do CT-e).
 */

const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const maiusculas = (v) => texto(v).toUpperCase();
const cortar = (v, n) => limparTexto(v, n);
const r2 = (v) => arredondar5(num(v), 2);
const r4 = (v) => arredondar5(num(v), 4);
const placa = (v) => maiusculas(v).replace(/[^A-Z0-9]/g, '');
const rntrc = (v) => (so(v).length === 8 && !/^0+$/.test(so(v)) ? so(v) : '');
const cep = (v) => (so(v).length === 8 && !/^0+$/.test(so(v)) ? so(v) : '');
const documentoValido = (v) => cpfValido(v) || cnpjValido(v);
const chaveValida = (c) => /^\d{44}$/.test(so(c)) && !/^0+$/.test(so(c));
const kg = (v) => Math.round(num(v));

const DOCUMENTO_DO_EMITENTE = { 1: 'CTE', 2: 'NFE', 3: 'NFE' };
/** cUnid do leiaute: KG e TON. */
const UNIDADES = ['01', '02'];
const MAX = { tara: 999999, condutores: 10, percurso: 25, municipios: 1000, seguradora: 30, apolice: 20, averbacao: 40, serie: 999 };

const temReboque = (m) => texto(m.possui_reboque) === '1' && placa(m.reboque_placa) !== '';
const doTerceiro = (v) => maiusculas(v) === 'N';
/** reboque_proprietario: 'SIM' quando é do emitente; 'NÃO' quando é de terceiro (o banco em latin1 pode devolver sem o til). */
const reboqueDeTerceiro = (m) => /^N/.test(maiusculas(m.reboque_proprietario));

/** O que exigencias.js precisa saber do MDF-e gravado. */
const paraExigencias = (d) => ({
	modal: d.mdfe.tipo_transporte, emitente: d.mdfe.tipo_emitente, transportador: d.mdfe.tipo_transportador, veiculo_proprio: !doTerceiro(d.mdfe.veiculo_pertence_emissor),
	documentos: d.documentos.length, ciots: d.ciots.length, ncm: d.mdfe.ncm_produto_predominante,
});

/** Pagamentos informados no próprio MDF-e: com algum, os do CT-e não entram em nada. */
const doMdfe = (d) => d.pagamentosMdfe || [];
const doCte = (d) => (doMdfe(d).length ? [] : d.pagamentos);
/** De onde sai o infPag: 'MDFE', 'CTE' ou null. */
const origemPagamento = (d) => pagamentoFrete.origem(doMdfe(d), doCte(d));

/** Seguros da tabela mdfe_seguros ou, sem nenhum, o das colunas antigas de cad_mdfe. */
function lerSeguros(d) {
	const m = d.mdfe;
	if (d.seguros.length) return d.seguros.map((s) => ({ nome: texto(s.nome), cnpj: so(s.cnpj), apolice: texto(s.apolice), averbacao: texto(s.averbacao), responsavel: so(s.responsavel) }));
	const antigo = { nome: texto(m.seguro_seguradora), cnpj: so(m.seguro_cpfncpj), apolice: texto(m.seguro_apolice), averbacao: texto(m.seguro_averbacao), responsavel: so(m.seguro_cpfncpj_responsavel) };
	return antigo.nome || antigo.apolice || antigo.averbacao ? [antigo] : [];
}

/**
 * Documentos por município de descarregamento. Com um município, todos vão nele; na carga fracionada, cada um vai para a cidade
 * do destinatário (NF-e) ou do fim da prestação (CT-e). Devolve { grupos: [{ ibge, nome, documentos }], problemas }.
 */
function distribuirDocumentos(d) {
	const m = d.mdfe;
	const principal = { ibge: int(m.municipio_descarregamento), nome: texto(d.municipios.descarregamento) };
	const lista = maiusculas(m.carga_fracionada) === 'S' && d.descarga.length ? d.descarga.map((x) => ({ ibge: int(x.ibge), nome: texto(x.nome) })) : [principal];
	const grupos = [...new Map(lista.map((x) => [x.ibge, { ...x, documentos: [] }])).values()];
	const problemas = [];
	if (grupos.length === 1) { grupos[0].documentos.push(...d.documentos); return { grupos, problemas }; }
	for (const doc of d.documentos) {
		const destino = int(doc.municipio_destino);
		const grupo = grupos.find((g) => g.ibge === destino);
		const rotulo = `${doc.tipo === 'CTE' ? 'O CT-e' : 'A NF-e'} ${so(doc.chave)}`;
		if (grupo) grupo.documentos.push(doc);
		else if (!destino) problemas.push(`${rotulo} não tem a cidade do destinatário no MaestriaTech: na carga fracionada, não é possível saber em qual cidade ela é descarregada.`);
		else problemas.push(`${rotulo} é de uma cidade (${texto(doc.nome_destino) || destino}) que não está nas cidades de descarregamento.`);
	}
	if (!problemas.length) for (const g of grupos.filter((x) => !x.documentos.length)) problemas.push(`A cidade de descarregamento ${g.nome || g.ibge} não tem nenhum documento.`);
	return { grupos, problemas };
}

function conferirProprietario(m, prefixo, rotulo) {
	const e = [];
	if (!documentoValido(m[`${prefixo}_cpfcnpj`])) e.push(`O CPF/CNPJ do proprietário ${rotulo} é inválido.`);
	if (cortar(m[`${prefixo}_razao`], 60).length < 2) e.push(`Informe o nome do proprietário ${rotulo}.`);
	if (!rntrc(m[`${prefixo}_rntrc`])) e.push(`Informe o RNTRC do proprietário ${rotulo} (8 dígitos): ele é obrigatório quando o veículo não é do emitente.`);
	return e;
}

function conferirPlacaTara(e, m, prefixo, rotulo) {
	if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa(m[`${prefixo}_placa`]))) e.push(`Informe a placa ${rotulo}.`);
	const renavam = so(m[`${prefixo}_renavan`]);
	if (renavam && !/^0+$/.test(renavam) && (renavam.length < 9 || renavam.length > 11)) e.push(`O RENAVAM ${rotulo} deve ter de 9 a 11 dígitos.`);
	if (!(kg(m[`${prefixo}_tara`]) > 0) || kg(m[`${prefixo}_tara`]) > MAX.tara) e.push(`Informe a tara ${rotulo} em kg (até 999.999).`);
}

/** Pendências que impedem a emissão (todas de uma vez, em pt-BR). */
function conferirDados(d) {
	const erros = [];
	const m = d.mdfe;
	const e = d.empresa || {};
	const emitente = texto(m.tipo_emitente);
	if (texto(m.modelo_serie) && texto(m.modelo_serie) !== '58') erros.push('A série do MDF-e não é do modelo 58.');
	if (texto(m.origem_serie) === 'T') erros.push('Este MDF-e não é de emissão própria (série de terceiros).');
	if (int(m.emissao_serie) !== 1) erros.push('A série deste MDF-e não está configurada para transmissão em modo normal.');
	if (!(int(m.serie) > 0) || int(m.serie) > MAX.serie) erros.push('O código da série do MDF-e deve ser de 1 a 999 (é ele que vai na chave de acesso).');
	if (!int(m.numero_mdfe)) erros.push('O MDF-e não tem número.');
	if (maiusculas(m.erro_grav) === 'S') erros.push('Este MDF-e foi gravado com erro: altere e grave de novo antes de transmitir.');
	if (!exigencias.rodoviario(m.tipo_transporte)) erros.push('Só o modal rodoviário é emitido pelo MaestriaTech.');
	if (!DOCUMENTO_DO_EMITENTE[emitente]) erros.push('Escolha o tipo de emitente.');

	if (!cnpjValido(e.CNPJ)) erros.push('O CNPJ da empresa emitente é inválido.');
	if (so(e.COD_CIDADE_IBGE).length !== 7) erros.push('Informe o município (código IBGE) da empresa emitente.');
	if (!/^[A-Z]{2}$/.test(maiusculas(e.ESTADO))) erros.push('Informe a UF da empresa emitente.');

	for (const [uf, municipio, nome] of [['uf_carregamento', 'municipio_carregamento', 'carregamento'], ['uf_descarregamento', 'municipio_descarregamento', 'descarregamento']]) {
		if (!/^[A-Z]{2}$/.test(maiusculas(m[uf]))) erros.push(`Informe a UF de ${nome}.`);
		if (so(m[municipio]).length !== 7 || !texto(d.municipios[nome])) erros.push(`Informe a cidade de ${nome}.`);
	}

	conferirPlacaTara(erros, m, 'veiculo', 'do veículo');
	if (kg(m.veiculo_peso_kg) > MAX.tara) erros.push('A capacidade do veículo em kg passa de 999.999.');
	if (!RODADOS[texto(m.info_rodo_tipo_rodado)]) erros.push('Informe o tipo de rodado do veículo.');
	if (!CARROCERIAS[texto(m.info_rodo_tipo_carroceria)]) erros.push('Informe o tipo de carroceria do veículo.');
	if (doTerceiro(m.veiculo_pertence_emissor)) erros.push(...conferirProprietario(m, 'veiculo_pertence_emissor', 'do veículo'));
	if (temReboque(m)) {
		conferirPlacaTara(erros, m, 'reboque', 'do reboque');
		if (kg(m.reboque_capacidade) > MAX.tara) erros.push('A capacidade do reboque em kg passa de 999.999.');
		if (!CARROCERIAS[texto(m.reboque_tipo_carroceria)]) erros.push('Informe o tipo de carroceria do reboque.');
		if (reboqueDeTerceiro(m)) erros.push(...conferirProprietario(m, 'reboque_proprietario', 'do reboque'));
	}
	if (!d.condutores.length) erros.push('Informe ao menos um condutor.');
	if (d.condutores.length > MAX.condutores) erros.push(`O MDF-e aceita no máximo ${MAX.condutores} condutores.`);
	for (const c of d.condutores) {
		if (cortar(c.nome, 60).length < 2) erros.push('Informe o nome de todos os condutores.');
		if (!cpfValido(c.cpf)) erros.push(`O CPF do condutor ${texto(c.nome) || 'sem nome'} é inválido.`);
	}

	if (!d.documentos.length) erros.push('Informe ao menos um documento (CT-e ou NF-e).');
	const esperado = DOCUMENTO_DO_EMITENTE[emitente];
	for (const doc of d.documentos) {
		if (!chaveValida(doc.chave)) erros.push(`A chave de acesso ${texto(doc.chave) || '(vazia)'} não tem 44 dígitos.`);
		else if (esperado && doc.tipo !== esperado) erros.push(`Com o tipo de emitente escolhido, o MDF-e só pode ter ${esperado === 'CTE' ? 'CT-e' : 'NF-e'} (${so(doc.chave)}).`);
	}
	if (d.documentos.length) erros.push(...distribuirDocumentos(d).problemas);
	if (d.trajeto.length > MAX.percurso) erros.push(`O percurso aceita no máximo ${MAX.percurso} UF.`);

	const unidade = texto(m.total_unidade);
	if (!UNIDADES.includes(unidade)) erros.push(`A unidade do peso "${UNIDADES_PESO[unidade] || unidade}" não é aceita no MDF-e: altere o MDF-e e informe o peso bruto em Kg ou Ton.`);
	if (!(num(m.total_peso_bruto) > 0)) erros.push('Informe o peso bruto total da carga.');
	if (!(num(m.total_valor_total_carga) > 0)) erros.push('Informe o valor total da carga.');
	if (!cortar(m.nome_produto_predominante, 120)) erros.push('Informe o produto predominante.');
	if (!TIPOS_CARGA.nomes[texto(m.tipo_carga_produto_predominante)]) erros.push('Informe o tipo de carga.');
	const ncm = so(m.ncm_produto_predominante);
	if (ncm && ncm.length !== 8) erros.push('O NCM do produto predominante deve ter 8 dígitos.');

	const x = paraExigencias(d);
	erros.push(...exigencias.conferirCiotNcm(x), ...exigencias.conferirPagamento(x, doCte(d), { informado: doMdfe(d).length > 0 }), ...pagamentoFrete.normalizar(doMdfe(d)).problemas);
	for (const c of d.ciots) {
		if (so(c.numero).length !== 12) erros.push(`O CIOT "${texto(c.numero)}" deve ter 12 dígitos.`);
		if (!documentoValido(c.documento)) erros.push(`O CPF/CNPJ do responsável do CIOT ${texto(c.numero)} é inválido.`);
	}
	for (const p of doCte(d).filter((y) => y.parcelas.length)) {
		if (!(p.total > 0)) erros.push(`O CT-e ${p.numero} não tem o valor a receber, que é o do pagamento do frete.`);
		if (p.parcelas.some((y) => !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(texto(y.vencimento)))) erros.push(`O CT-e ${p.numero} tem parcela sem vencimento.`);
	}

	const fornecedor = so(m.vale_padagio_cnpj_fornecedor);
	if (/[1-9]/.test(fornecedor)) {
		if (!cnpjValido(fornecedor)) erros.push('O CNPJ do fornecedor do vale-pedágio é inválido.');
		if (/[1-9]/.test(so(m.vale_padagio_resp_pagamento)) && !documentoValido(m.vale_padagio_resp_pagamento)) erros.push('O CPF/CNPJ do responsável pelo pagamento do vale-pedágio é inválido.');
	}
	const contratante = so(m.cpf_cnpj_contratante);
	if (/[1-9]/.test(contratante) && !documentoValido(contratante)) erros.push('O CPF/CNPJ do contratante é inválido.');
	for (const s of lerSeguros(d)) {
		const nome = s.nome || 'sem nome';
		if (!s.nome || !cnpjValido(s.cnpj)) erros.push(`A seguradora ${nome} está sem nome ou com o CNPJ inválido no cadastro.`);
		if (cortar(s.apolice, 60).length > MAX.apolice) erros.push(`A apólice do seguro da ${nome} passa de ${MAX.apolice} caracteres.`);
		if (cortar(s.averbacao, 60).length > MAX.averbacao) erros.push(`A averbação do seguro da ${nome} passa de ${MAX.averbacao} caracteres.`);
	}
	return [...new Set(erros)];
}

/** Orientações que não impedem transmitir (regras facultativas da SEFAZ ou que dependem de cadastro externo). */
function avisos(d) {
	const m = d.mdfe;
	const x = paraExigencias(d);
	if (!exigencias.transporteParaTerceiros(x)) return [];
	const lista = exigencias.avisosTac(x, { temPagamento: origemPagamento(d) !== null });
	lista.push(...exigencias.avisosPagamento(x, doCte(d), { informado: doMdfe(d).length > 0 }));
	const seguros = lerSeguros(d);
	if (['1', '3'].includes(texto(m.tipo_emitente)) && (!seguros.length || seguros.some((s) => !s.apolice || !s.averbacao))) {
		lista.push('O seguro da carga está sem seguradora, apólice ou averbação: a SEFAZ costuma exigir os três do prestador de serviço de transporte.');
	}
	if (exigencias.cargaLotacao(d.documentos.length) && !(cep(m.cep_carregamento) && cep(m.cep_descarregamento))) {
		lista.push('Com um único documento (carga lotação), informe os CEP de carregamento e de descarregamento: a SEFAZ pode rejeitar o MDF-e sem eles.');
	}
	if (!/[1-9]/.test(so(m.cpf_cnpj_contratante))) lista.push('O contratante do transporte não foi informado: a SEFAZ pode rejeitar o MDF-e sem ele.');
	return lista;
}

function montarProprietario(m, prefixo) {
	const ie = maiusculas(m[`${prefixo}_inscricao`]);
	const uf = maiusculas(prefixo === 'veiculo_pertence_emissor' ? m.veiculo_pertence_emissor_uf_veiculo : m.reboque_proprietario_uf);
	// IE e UF andam juntas no leiaute; sem uma delas, nenhuma vai
	const inscricao = /^ISENT/.test(ie) ? 'ISENTO' : so(ie);
	const comIe = inscricao && inscricao.length <= 14 && /^[A-Z]{2}$/.test(uf);
	const tipo = texto(m[`${prefixo}_tipo_proprietario`]).slice(0, 1);
	return {
		...documento(m[`${prefixo}_cpfcnpj`]), RNTRC: rntrc(m[`${prefixo}_rntrc`]), xNome: cortar(m[`${prefixo}_razao`], 60),
		IE: comIe ? inscricao : undefined, UF: comIe ? uf : undefined, tpProp: ['0', '1'].includes(tipo) ? tipo : '2',
	};
}

const renavamDe = (v) => (so(v) && !/^0+$/.test(so(v)) ? so(v) : undefined);

const TP_COMP = { VALE_PEDAGIO: '01', IMPOSTOS: '02', DESPESAS: '03', FRETE: '04', OUTROS: '99' };
const TP_ANTECIP = { NAO_PERMITE: '0', PERMITE: '1', PERMITE_COM_CONFIRMACAO: '2' };

/** Texto opcional de 2 a 60 caracteres: o que fica menor depois de tirar os caracteres que o XML não leva não vai. */
const texto2 = (v) => (cortar(v, 60).length >= 2 ? cortar(v, 60) : undefined);

/** infPag de um pagamento informado no MDF-e, na ordem das tags do XSD. */
function montarPagamento(p) {
	const aPrazo = p.forma === 'A_PRAZO';
	return {
		xNome: texto2(p.responsavel_nome), ...documento(p.responsavel_documento),
		Comp: p.componentes.map((c) => ({ tpComp: TP_COMP[c.tipo], vComp: r2(c.valor), xComp: texto2(c.descricao) })),
		vContrato: r2(p.valor_contrato), indAltoDesemp: p.alto_desempenho ? '1' : undefined, indPag: aPrazo ? '1' : '0',
		vAdiant: aPrazo && p.valor_adiantamento ? r2(p.valor_adiantamento) : undefined, indAntecipaAdiant: aPrazo && p.antecipa_adiantamento ? '1' : undefined,
		infPrazo: aPrazo ? p.parcelas.map((x) => ({ nParcela: String(x.numero).padStart(3, '0'), dVenc: x.vencimento, vParcela: r2(x.valor) })) : undefined,
		tpAntecip: aPrazo ? TP_ANTECIP[p.antecipacao_parcelas] : undefined,
		infBanc: { CONTA_BANCARIA: { codBanco: p.banco, codAgencia: p.agencia }, PIX: { PIX: p.chave_pix }, INSTITUICAO_PAGAMENTO: { CNPJIPEF: p.cnpj_instituicao } }[p.recebimento],
	};
}

function montarRodo(d) {
	const m = d.mdfe;
	const antt = { RNTRC: rntrc(m.info_rodo_rntrc) || undefined };
	antt.infCIOT = d.ciots.map((c) => ({ CIOT: so(c.numero), ...documento(c.documento) }));
	if (/[1-9]/.test(so(m.vale_padagio_cnpj_fornecedor))) {
		const pagador = documento(m.vale_padagio_resp_pagamento);
		const eixos = texto(m.quantidade_eixos_veiculo);
		antt.valePed = {
			disp: [{
				CNPJForn: so(m.vale_padagio_cnpj_fornecedor), CNPJPg: pagador.CNPJ, CPFPg: pagador.CPF && /[1-9]/.test(pagador.CPF) ? pagador.CPF : undefined,
				nCompra: int(m.vale_padagio_numero_comprovante) > 0 ? String(int(m.vale_padagio_numero_comprovante)) : undefined, vValePed: r2(m.vale_padagio_valor),
			}],
			categCombVeic: eixos !== 'NENHUM' && EIXOS.nomes[eixos] ? eixos : undefined,
		};
	}
	if (/[1-9]/.test(so(m.cpf_cnpj_contratante))) antt.infContratante = [{ xNome: cortar(m.nome_contratante, 60) || undefined, ...documento(m.cpf_cnpj_contratante) }];
	const hoje = dataHoraBrasilia(d.agora).slice(0, 10);
	antt.infPag = doMdfe(d).length ? doMdfe(d).map(montarPagamento) : d.pagamentos.filter((p) => p.parcelas.length && p.banco).map((p) => {
		const pagador = p.pagador && documentoValido(p.pagador.documento) ? p.pagador : { nome: d.empresa.RAZAO_SOCIAL, documento: d.empresa.CNPJ };
		const aPrazo = p.parcelas.some((x) => x.vencimento > hoje);
		return {
			xNome: cortar(pagador.nome, 60), ...documento(pagador.documento),
			Comp: [{ tpComp: '04', vComp: r2(p.total), xComp: 'Frete principal' }], vContrato: r2(p.total), indPag: aPrazo ? '1' : '0',
			infPrazo: aPrazo ? p.parcelas.map((x, i) => ({ nParcela: String(x.parcela || i + 1).padStart(3, '0'), dVenc: x.vencimento, vParcela: r2(x.valor) })) : undefined,
			infBanc: { ...p.banco },
		};
	});
	const rodo = {
		infANTT: antt,
		veicTracao: {
			cInt: '1', placa: placa(m.veiculo_placa), RENAVAM: renavamDe(m.veiculo_renavan), tara: String(kg(m.veiculo_tara)), capKG: String(kg(m.veiculo_peso_kg)),
			prop: doTerceiro(m.veiculo_pertence_emissor) ? montarProprietario(m, 'veiculo_pertence_emissor') : undefined,
			condutor: d.condutores.map((c) => ({ xNome: cortar(c.nome, 60), CPF: so(c.cpf) })),
			tpRod: texto(m.info_rodo_tipo_rodado), tpCar: texto(m.info_rodo_tipo_carroceria), UF: maiusculas(m.veiculo_uf),
		},
		codAgPorto: cortar(m.info_rodo_codigo_agen_porto, 16) || undefined,
	};
	if (temReboque(m)) {
		rodo.veicReboque = [{
			cInt: '1', placa: placa(m.reboque_placa), RENAVAM: renavamDe(m.reboque_renavan), tara: String(kg(m.reboque_tara)), capKG: String(kg(m.reboque_capacidade)),
			prop: reboqueDeTerceiro(m) ? montarProprietario(m, 'reboque_proprietario') : undefined, tpCar: texto(m.reboque_tipo_carroceria), UF: maiusculas(m.reboque_uf),
		}];
	}
	return rodo;
}

function montarSeguros(d) {
	// 1 emitente, 2 tomador; o padrão antigo da coluna é 'N', que o desktop mandava como emitente
	const respSeg = texto(d.mdfe.responsavel_seguro) === '2' ? '2' : '1';
	return lerSeguros(d).map((s) => ({
		infResp: { respSeg, ...(documentoValido(s.responsavel) ? documento(s.responsavel) : {}) },
		infSeg: { xSeg: cortar(s.nome, MAX.seguradora), CNPJ: s.cnpj },
		nApol: cortar(s.apolice, MAX.apolice) || undefined, nAver: s.averbacao ? [cortar(s.averbacao, MAX.averbacao)] : undefined,
	}));
}

/** Monta o corpo do POST /api/v1/mdfe/emitir. Devolve { corpo }. */
function montarCorpo(d) {
	const m = d.mdfe;
	const e = d.empresa;
	const fone = so(e.TELEFONE);
	const ie = so(e.INSCRICAO);
	const tpTransp = exigencias.tpTransp(paraExigencias(d));
	const { grupos } = distribuirDocumentos(d);
	const lotacao = exigencias.cargaLotacao(d.documentos.length) && cep(m.cep_carregamento) && cep(m.cep_descarregamento);
	const qtd = (tipo) => d.documentos.filter((x) => x.tipo === tipo).length;
	const corpo = {
		empresa_cnpj: so(e.CNPJ),
		ambiente: d.ambiente,
		numero: String(int(m.numero_mdfe)),
		serie: String(int(m.serie)),            // código interno da série, como o desktop
		data_emissao: dataHoraBrasilia(d.agora),
		ide: {
			tpEmit: texto(m.tipo_emitente), tpTransp: tpTransp || undefined, UFIni: maiusculas(m.uf_carregamento), UFFim: maiusculas(m.uf_descarregamento),
			infMunCarrega: [{ cMunCarrega: so(m.municipio_carregamento), xMunCarrega: cortar(d.municipios.carregamento, 60) }],
			infPercurso: d.trajeto.map((uf) => ({ UFPer: uf })),
		},
		emit: {
			// O leiaute do MDF-e só aceita números na IE do emitente: isento vai sem a tag
			IE: ie.length >= 2 && ie.length <= 14 ? ie : undefined, xNome: cortar(e.RAZAO_SOCIAL, 60), xFant: cortar(e.NOME_FANTASIA, 60) || undefined,
			enderEmit: {
				xLgr: cortar(e.ENDERECO, 60) || 'NAO INFORMADO', nro: cortar(e.NUMERO, 60) || 'S/N', xCpl: cortar(e.COMPLEMENTO, 60) || undefined,
				xBairro: cortar(e.BAIRRO, 60) || 'NAO INFORMADO', cMun: so(e.COD_CIDADE_IBGE), xMun: cortar(d.municipios.empresa || e.CIDADE, 60),
				CEP: cep(e.CEP) || undefined, UF: maiusculas(e.ESTADO), fone: fone.length >= 7 && fone.length <= 12 ? fone : undefined,
			},
		},
		infModal: { rodo: montarRodo(d) },
		infDoc: {
			infMunDescarga: grupos.map((g) => ({
				cMunDescarga: String(g.ibge), xMunDescarga: cortar(g.nome, 60),
				infCTe: g.documentos.filter((x) => x.tipo === 'CTE').map((x) => ({ chCTe: so(x.chave) })),
				infNFe: g.documentos.filter((x) => x.tipo === 'NFE').map((x) => ({ chNFe: so(x.chave) })),
			})),
		},
		seg: montarSeguros(d),
		prodPred: {
			tpCarga: texto(m.tipo_carga_produto_predominante), xProd: cortar(m.nome_produto_predominante, 120), NCM: so(m.ncm_produto_predominante) || undefined,
			infLotacao: lotacao ? { infLocalCarrega: { CEP: cep(m.cep_carregamento) }, infLocalDescarrega: { CEP: cep(m.cep_descarregamento) } } : undefined,
		},
		tot: {
			qCTe: qtd('CTE') ? String(qtd('CTE')) : undefined, qNFe: qtd('NFE') ? String(qtd('NFE')) : undefined,
			vCarga: r2(m.total_valor_total_carga), cUnid: texto(m.total_unidade), qCarga: r4(m.total_peso_bruto),
		},
		lacres: texto(m.numero_lacre) ? [{ nLacre: cortar(m.numero_lacre, 60) }] : undefined,
		infAdic: { infCpl: cortar([m.dados1, m.dados2, m.dados3, m.dados4, m.dados5].map(texto).filter(Boolean).join('; '), 5000) || undefined },
	};
	return { corpo: limpar(corpo) };
}

/** Chave de acesso do MDF-e que o SysNF vai montar com este corpo e este código numérico (44 dígitos). */
function montarChave(corpo, codigo) {
	const base = `${corpo.emit.enderEmit.cMun.slice(0, 2)}${corpo.data_emissao.slice(2, 4)}${corpo.data_emissao.slice(5, 7)}${corpo.empresa_cnpj}58${corpo.serie.padStart(3, '0')}${corpo.numero.padStart(9, '0')}1${codigo}`;
	let soma = 0;
	let peso = 2;
	for (let i = base.length - 1; i >= 0; i -= 1) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const resto = soma % 11;
	return base + (resto < 2 ? 0 : 11 - resto);
}

module.exports = { UNIDADES, conferirDados, avisos, montarCorpo, montarChave, distribuirDocumentos, lerSeguros, paraExigencias, origemPagamento };
