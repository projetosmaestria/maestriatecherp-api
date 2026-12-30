const { limparTexto, arredondar5 } = require('./nfse_dps');
const { cpfValido, cnpjValido, crtDaEmpresa, CST_IBSCBS_COM_VALORES } = require('./nfe_payload');

/*
 * Corpo de emissão do CT-e (modelo 57, leiaute 4.00, só modal rodoviário) para o SysNF (POST /api/v1/cte/emitir), montado a
 * partir de cad_cte e das tabelas filhas como o ADDCTe do desktop (VENDAS/CTe.pas). Funções puras: os dados chegam já lidos
 * do banco (cte.js, carregarDados). O corpo espelha o XML (chaves = nomes das tags; o SysNF põe na ordem do XSD e preenche
 * cUF, cCT, mod, serie, nCT, dhEmi, tpEmis, cDV, tpAmb, procEmi, verProc, emit/CNPJ, versaoModal, infRespTec e o QR Code).
 * Contrato: docs/cte_modelo57.md do SysNF.
 *
 * Diferenças em relação ao desktop (correções):
 *   - tpCTe 2 (anulação) não existe mais na 4.00 e o CST 45 não existe no CT-e (ICMS45 aceita 40, 41 e 51): recusados aqui;
 *   - ICMS20 leva pRedBC (PERC_REDUCAO_BC), obrigatório no leiaute;
 *   - tomador "outros" (toma4) vai com os dados do cliente LIG_ID_TOMADOR (o desktop mandava o grupo vazio);
 *   - IE só para CNPJ (o desktop mandava o RG da pessoa física como IE do remetente);
 *   - CT-e anterior vai em docAnt e só repete em infOutros quando não há outro documento (a SEFAZ exige infDoc na subcontratação
 *     e no redespacho, rejeição 693, e o proíbe no redespacho intermediário, 694); substituído vai em infCteSub;
 *   - vTotDFe em todo CT-e (NT 2026.004) e, a partir de 01/03/2027, com o IBS e a CBS somados (rejeição 365; a NT 2027.001
 *     manteve a regra de 2026, sem somar, até 28/02/2027);
 *   - indAlteraToma quando o substituto muda o tomador, e a observação da substituição em xObs (o desktop só a gravava);
 *   - sem infTribFed (vPIS/vCOFINS), que saiu do leiaute 4.00;
 *   - unidade da carga fora das seis do leiaute é convertida quando é conhecida (PC, BR, RL → UNIDADE; TO → TON) e recusada
 *     nas demais (o desktop transmitia qualquer outra como M3, sem aviso).
 */

const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const r2 = (v) => arredondar5(num(v), 2);
const r4 = (v) => arredondar5(num(v), 4);
const cortar = (v, n) => limparTexto(v, n);
const chaveValida = (c) => /^\d{44}$/.test(so(c)) && !/^0+$/.test(so(c));
/** Data do banco (Date ou texto) → AAAA-MM-DD; vazio quando não há data. */
function data(v) {
	if (!v) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	const s = String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith('0000') ? s : '';
}
/** Hora de Brasília (UTC-3) no formato do CT-e: AAAA-MM-DDThh:mm:ss-03:00. */
const dataHoraBrasilia = (agora) => `${new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 19)}-03:00`;

/** Tipos aceitos nesta etapa. */
const TIPOS_CTE = { 0: 'normal', 1: 'complemento de valores', 3: 'substituto' };
const TIPOS_SERVICO = ['0', '1', '2', '3', '4'];
/** tpServ que exige o CT-e anterior (docAnt): subcontratação, redespacho e redespacho intermediário. */
const COM_ANTERIOR = ['1', '2', '3'];
const TOMADORES = { 0: 'remetente', 1: 'expedidor', 2: 'recebedor', 3: 'destinatário', 4: 'outros' };
/** cUnid do infQ (cte_itens_carga.UNIDADE, como o desktop). */
const UNIDADES = { M3: '00', KG: '01', TON: '02', UNIDADE: '03', LITROS: '04', MMBTU: '05' };
/**
 * Siglas do cadastro de unidades que equivalem a uma das seis do leiaute. As do desktop (TextoPadraoUnidadeCarga, usada só
 * ao importar a nota) mais as peças, barras e rolos, que são contados. Metro, M2, caixa e siglas de sentido incerto ficam de
 * fora: a quantidade não é convertida, então trocar só a unidade informaria uma carga errada.
 */
const EQUIVALENTES = {
	KG: ['K', 'KILO', 'KILOS', 'QUILO', 'QUILOS', 'KGS'],
	TON: ['T', 'TO', 'TONE', 'TONELADA', 'TONELADAS'],
	UNIDADE: ['UN', 'UND', 'UNI', 'UNID', 'UNIDAD', 'UNIDADES', 'PC', 'PCS', 'PCA', 'PEC', 'PECA', 'PECAS', 'BR', 'BARRA', 'BARRAS', 'RL', 'ROLO', 'ROLOS'],
	LITROS: ['L', 'LT', 'LTS', 'LITRO'],
};
const UNIDADE_DA_SIGLA = new Map([
	...Object.keys(UNIDADES).map((u) => [u, u]),
	...Object.entries(EQUIVALENTES).flatMap(([u, siglas]) => siglas.map((s) => [s, u])),
]);
/** Unidade do leiaute (chave de UNIDADES) da sigla gravada na carga; null quando não há equivalência segura. Aceita "PC." e "2-TON". */
function unidadeDaCarga(sigla) {
	const s = texto(sigla).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/^0?[0-5]\s*-\s*/, '').replace(/\.$/, '').trim();
	return UNIDADE_DA_SIGLA.get(s) || null;
}
/** COD_CST do cad_cte → grupo do ICMS (99 é o Simples Nacional no SAX). */
const CST_ICMS = { 0: 'ICMS00', 20: 'ICMS20', 40: 'ICMS45', 41: 'ICMS45', 51: 'ICMS45', 90: 'ICMS90', 99: 'ICMSSN' };

/** CNPJ ou CPF da parte (chave do XML conforme o tamanho). */
function documento(v) {
	const d = so(v);
	if (d.length === 14) return { CNPJ: d };
	if (d.length === 11) return { CPF: d };
	return {};
}

/** IE da parte: só pessoa jurídica; "ISENTO" vai como está. */
function inscricao(doc, ie) {
	if (so(doc).length !== 14) return undefined;
	if (/^isent/i.test(texto(ie))) return 'ISENTO';
	return so(ie) || undefined;
}

function endereco(p) {
	return {
		xLgr: cortar(p.endereco, 255) || 'NAO INFORMADO', nro: cortar(p.numero, 60) || 'S/N', xCpl: cortar(p.complemento, 60) || undefined,
		xBairro: cortar(p.bairro, 60) || 'NAO INFORMADO', cMun: so(p.municipio_ibge), xMun: cortar(p.municipio, 60), CEP: so(p.cep).length === 8 ? so(p.cep) : undefined,
		UF: texto(p.uf).toUpperCase(),
	};
}

/** rem, exped, receb, dest e toma4: documento, IE, nome, telefone, endereço (tag própria de cada parte) e e-mail. */
function montarParte(p, tagEndereco) {
	if (!p) return undefined;
	const fone = so(p.telefone);
	const email = texto(p.email).split(/[;,\s]+/).find((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
	return {
		...documento(p.documento), IE: inscricao(p.documento, p.inscricao), xNome: cortar(p.nome, 60),
		fone: fone.length >= 7 && fone.length <= 12 && !/^0+$/.test(fone) ? fone : undefined,
		[tagEndereco]: endereco(p), email: email ? cortar(email, 60) : undefined,
	};
}

function montarIcms(c) {
	const cst = int(c.COD_CST);
	// O valor gravado é base × incidência × alíquota; o XML não tem a incidência, e a SEFAZ confere vBC × pICMS = vICMS
	const incidencia = num(c.ALIQUOTA_INCIDENCIA_ICMS);
	const vBC = incidencia > 0 && incidencia < 100 ? r2((num(c.VALOR_BC_ICMS) * incidencia) / 100) : r2(c.VALOR_BC_ICMS);
	const valores = { vBC, pICMS: r2(c.ALIQ_ICMS), vICMS: r2(c.VALOR_ICMS) };
	// cBenef só vai junto com vICMSDeson (sequência do leiaute 4.00); o SAX não guarda o valor desonerado: 0, como o ACBr do desktop
	const benef = texto(c.CODIGO_BENEFICIO_FISCAL) ? { vICMSDeson: 0, cBenef: texto(c.CODIGO_BENEFICIO_FISCAL) } : {};
	switch (cst) {
		case 0: return { ICMS00: { CST: '00', ...valores } };
		case 20: return { ICMS20: { CST: '20', pRedBC: r2(c.PERC_REDUCAO_BC), ...valores, ...benef } };
		case 40: case 41: case 51: return { ICMS45: { CST: String(cst), ...benef } };
		case 90: return { ICMS90: { CST: '90', pRedBC: num(c.PERC_REDUCAO_BC) > 0 ? r2(c.PERC_REDUCAO_BC) : undefined, ...valores, ...benef } };
		case 99: return { ICMSSN: { CST: '90', indSN: '1' } };
		default: return null;
	}
}

/** Grupo IBSCBS do CT-e (cte_ibscbs), como o desktop: gDif, gRed e gDevTrib só quando existem; gTribRegular quando a classificação exige. */
function montarIbsCbs(ib) {
	if (!ib) return null;
	const cst = texto(ib.SITUACAO_TRIBUTARIA_IBSCBS);
	const classificacao = texto(ib.CLASSIFICACAO_TRIBUTARIA_IBSCBS);
	if (!cst || !classificacao) return null;
	const r = { CST: cst, cClassTrib: classificacao };
	if (!CST_IBSCBS_COM_VALORES.includes(cst)) return r;
	const tributo = (sufixo, p, v) => {
		const t = { [p]: r4(ib[`ALIQUOTA_${sufixo}`]) };
		if (num(ib[`DIFERIMENTO_${sufixo}`]) > 0) t.gDif = { pDif: r4(ib[`DIFERIMENTO_${sufixo}`]), vDif: r2(ib[`VALOR_DIFERIMENTO_${sufixo}`]) };
		if (texto(ib[`DEVOLUCAO_${sufixo}`]) === 'S') t.gDevTrib = { vDevTrib: r2(ib[`VALOR_DEVOLUCAO_${sufixo}`]) };
		if (num(ib[`REDUCAO_ALIQUOTA_${sufixo}`]) > 0) t.gRed = { pRedAliq: r4(ib[`REDUCAO_ALIQUOTA_${sufixo}`]), pAliqEfet: r4(ib[`ALIQUOTA_EFETIVA_${sufixo}`]) };
		t[v] = r2(ib[`VALOR_${sufixo}`]);
		return t;
	};
	const g = {
		vBC: r2(ib.VALOR_BASE_CALCULO),
		gIBSUF: tributo('IBS_ESTADUAL', 'pIBSUF', 'vIBSUF'),
		gIBSMun: tributo('IBS_MUNICIPAL', 'pIBSMun', 'vIBSMun'),
		vIBS: r2(num(ib.VALOR_IBS_ESTADUAL) + num(ib.VALOR_IBS_MUNICIPAL)),
		gCBS: tributo('CBS', 'pCBS', 'vCBS'),
	};
	if (num(ib.EXIGE_REGULAR) > 0) {
		g.gTribRegular = {
			CSTReg: texto(ib.SITUACAO_TRIBUTARIA_REGULAR_ID), cClassTribReg: texto(ib.CLASSIFICACAO_TRIBUT_REGULAR_ID),
			pAliqEfetRegIBSUF: r4(ib.ALIQUOTA_IBS_ESTADUAL_REGULAR), vTribRegIBSUF: r2(ib.VALOR_IBS_ESTADUAL_REGULAR),
			pAliqEfetRegIBSMun: r4(ib.ALIQUOTA_IBS_MUNICIPAL_REGULAR), vTribRegIBSMun: r2(ib.VALOR_IBS_MUNICIPAL_REGULAR),
			pAliqEfetRegCBS: r4(ib.ALIQUOTA_CBS_REGULAR), vTribRegCBS: r2(ib.VALOR_CBS_REGULAR),
		};
	}
	r.gIBSCBS = g;
	return r;
}

/** Documentos transportados e anteriores (cte_documentos_anexos), como o ADDCTe. */
function montarDocumentos(d) {
	const c = d.cte;
	const tpServ = texto(c.TIPO_SERV);
	const dPrev = data(c.DATA_PREVISAO_ENTREGA) || undefined;
	const infNFe = []; const infOutros = []; const emiDocAnt = []; const anteriores = [];
	const outro = (doc, tipo) => ({ tpDoc: '99', descOutros: cortar(tipo || 'OUTROS', 100), nDoc: cortar(doc.NUMERO, 20) || undefined, dEmi: data(doc.DATA_EMISSAO) || undefined, vDocFisc: num(doc.TOTAL) > 0 ? r2(doc.TOTAL) : undefined, dPrev });
	for (const doc of d.documentos) {
		const tipo = texto(doc.TIPO_DOC).toUpperCase();
		if (tipo === 'NFE') {
			if (chaveValida(doc.CHAVE)) infNFe.push({ chave: so(doc.CHAVE), dPrev });
		} else if (tipo === 'CTE') {
			// Serviço normal não aceita docAnt (rejeição 747): o CT-e vai como outro documento, como no desktop
			if (!COM_ANTERIOR.includes(tpServ)) { infOutros.push(outro(doc, 'CTE')); continue; }
			anteriores.push(outro(doc, 'CTE'));
			const ant = { ...documento(doc.DOCUMENTO_EMISSOR), IE: inscricao(doc.DOCUMENTO_EMISSOR, doc.IE_EMISSOR), xNome: cortar(doc.NOME_EMISSOR, 60), UF: texto(doc.UF_EMISSOR).toUpperCase() || undefined };
			ant.idDocAnt = [chaveValida(doc.CHAVE)
				? { idDocAntEle: [{ chCTe: so(doc.CHAVE) }] }
				: { idDocAntPap: [{ tpDoc: '07', serie: cortar(doc.SERIE, 3) || undefined, nDoc: cortar(doc.NUMERO, 30), dEmi: data(doc.DATA_EMISSAO) }] }];
			emiDocAnt.push(ant);
		} else if (!['SUB', 'ANU'].includes(tipo)) {
			infOutros.push(outro(doc, tipo));
		}
	}
	if (['3', '4'].includes(tpServ)) return { infNFe: [], infOutros: [], emiDocAnt };
	if (!infNFe.length && !infOutros.length) infOutros.push(...anteriores);
	return { infNFe, infOutros, emiDocAnt };
}

/** Pendências que impedem a emissão (todas de uma vez, em pt-BR). */
function conferirDados(d) {
	const erros = [];
	const c = d.cte;
	const e = d.empresa || {};
	const tipo = texto(c.TIPO_CTE);
	if (texto(c.MODELO_SERIE) && texto(c.MODELO_SERIE) !== '57') erros.push('A série do CT-e não é do modelo 57.');
	if (texto(c.ORIGEM_SERIE) === 'T') erros.push('Este CT-e não é de emissão própria (série de terceiros).');
	if (int(c.EMISSAO_SERIE) !== 1) erros.push('A série deste CT-e não está configurada para transmissão em modo normal.');
	if (!int(c.NUMERO_CTE)) erros.push('O CT-e não tem número.');
	if (texto(c.TIPO_MODAL) !== '1') erros.push('Só o modal rodoviário é emitido pelo MaestriaTech.');
	if (tipo === '2') erros.push('O CT-e de anulação não existe mais no leiaute 4.00: use o evento de prestação de serviço em desacordo.');
	else if (!(tipo in TIPOS_CTE)) erros.push(`Tipo de CT-e "${tipo}" não aceito (normal, complemento de valores ou substituto).`);
	if (!TIPOS_SERVICO.includes(texto(c.TIPO_SERV))) erros.push('Informe o tipo de serviço.');
	if (so(c.CFOP).length !== 4) erros.push('Informe o CFOP do CT-e.');
	if (!cnpjValido(e.CNPJ)) erros.push('O CNPJ da empresa emitente é inválido.');
	if (!so(e.INSCRICAO)) erros.push('Informe a inscrição estadual da empresa emitente.');
	if (so(e.COD_CIDADE_IBGE).length !== 7) erros.push('Informe o município (código IBGE) da empresa emitente.');
	for (const [campo, nome] of [['COD_MUN_ENVIO', 'de envio'], ['COD_MUN_INI', 'de início da prestação'], ['COD_MUN_FIM', 'de fim da prestação']]) {
		if (so(c[campo]).length !== 7) erros.push(`Informe o município ${nome}.`);
	}
	const partes = d.partes || {};
	for (const [chave, nome] of [['rem', 'remetente'], ['exped', 'expedidor'], ['receb', 'recebedor'], ['dest', 'destinatário'], ['toma', 'tomador']]) {
		const p = partes[chave];
		if (!p) continue;
		if (!cpfValido(p.documento) && !cnpjValido(p.documento)) erros.push(`O CPF/CNPJ do ${nome} (${texto(p.nome) || 'sem nome'}) é inválido.`);
		if (so(p.municipio_ibge).length !== 7) erros.push(`Informe o município (código IBGE) do ${nome} (${texto(p.nome) || 'sem nome'}).`);
	}
	const tomador = texto(c.TOMADOR_RESPONSAVEL);
	const daParte = { 0: 'rem', 1: 'exped', 2: 'receb', 3: 'dest', 4: 'toma' }[tomador];
	if (!daParte) erros.push('Informe o tomador do serviço.');
	else if (!partes[daParte]) erros.push(`O tomador é o ${TOMADORES[tomador]}, mas ele não foi informado no CT-e.`);
	if (!['1', '2', '9'].includes(texto(c.IND_IE_TOMADOR))) erros.push('Informe o indicador de IE do tomador.');
	const icms = montarIcms(c);
	if (int(c.COD_CST) === 45) erros.push('O CST 45 não existe no CT-e 4.00: use 40 (isenção), 41 (não tributado) ou 51 (diferimento).');
	else if (!icms) erros.push(`CST do ICMS "${texto(c.COD_CST)}" não aceito no CT-e (00, 20, 40, 41, 51, 90 ou Simples Nacional).`);
	if (int(c.COD_CST) === 20 && !(num(c.PERC_REDUCAO_BC) > 0)) erros.push('Com o CST 20, informe o percentual de redução da base do ICMS.');
	const vTPrest = r2(c.TOTAL_PRESTACAO_SERVICO);
	if (vTPrest > 0) {
		const soma = r2(d.composicao.reduce((s, x) => s + num(x.VALOR), 0));
		if (!d.composicao.length) erros.push('Informe os componentes do valor da prestação (composição do serviço).');
		else if (Math.abs(soma - vTPrest) > 0.009) erros.push(`A soma dos componentes da prestação (${soma.toFixed(2)}) é diferente do total da prestação (${vTPrest.toFixed(2)}).`);
	}
	if (tipo === '0' || tipo === '3') {
		if (!cortar(c.PRODUTO_PREDOMINANTE, 60)) erros.push('Informe o produto predominante da carga.');
		if (!d.carga.length) erros.push('Informe ao menos um item de quantidade da carga.');
		for (const sigla of new Set(d.carga.filter((q) => !unidadeDaCarga(q.UNIDADE)).map((q) => texto(q.UNIDADE)))) {
			erros.push(sigla ? `Unidade da carga "${sigla}" não aceita no CT-e: altere o CT-e e informe a quantidade em M3, KG, TON, UNIDADE, LITROS ou MMBTU.`
				: 'Informe a unidade da carga (M3, KG, TON, UNIDADE, LITROS ou MMBTU).');
		}
		if (so(d.rntrc).length !== 8) erros.push('Informe o RNTRC (8 dígitos) da empresa ou do CT-e.');
		const docs = montarDocumentos(d);
		if (COM_ANTERIOR.includes(texto(c.TIPO_SERV)) && !docs.emiDocAnt.length) erros.push('Na subcontratação e no redespacho, informe os CT-e anteriores (documentos do tipo CT-e).');
		if (!docs.infNFe.length && !docs.infOutros.length && !docs.emiDocAnt.length) erros.push('Informe ao menos um documento transportado (NF-e ou outro documento).');
		if (tipo === '3' && !d.documentos.some((x) => texto(x.TIPO_DOC).toUpperCase() === 'SUB' && chaveValida(x.CHAVE))) erros.push('No CT-e substituto, informe a chave do CT-e substituído (documento do tipo SUB).');
	}
	if (tipo === '1' && !chaveValida(d.complementado)) erros.push('No CT-e de complemento, informe o CT-e complementado (com chave de acesso).');
	return erros;
}

/** Início da soma do IBS e da CBS no total do documento (NT 2027.001: a regra de 2026 vale até 28/02/2027 23:59). */
const INICIO_IBSCBS_NO_TOTAL = '2027-03-01';

/** Total do documento: o da prestação até 28/02/2027 e, a partir de 01/03/2027, mais o IBS e a CBS (NT 2026.004, rejeição 365). */
function totalDoDocumento(vTPrest, ibsCbs, emissao) {
	const g = ibsCbs && ibsCbs.gIBSCBS;
	if (!g || String(emissao).slice(0, 10) < INICIO_IBSCBS_NO_TOTAL) return vTPrest;
	return r2(vTPrest + num(g.vIBS) + num(g.gCBS && g.gCBS.vCBS));
}

/** O substituto indica outro tomador? original = { TOMADOR_RESPONSAVEL, LIG_ID_TOMADOR } do CT-e substituído. */
function tomadorMudou(c, original) {
	if (!original) return false;
	if (texto(c.TOMADOR_RESPONSAVEL) !== texto(original.TOMADOR_RESPONSAVEL)) return true;
	return texto(c.TOMADOR_RESPONSAVEL) === '4' && int(c.LIG_ID_TOMADOR) !== int(original.LIG_ID_TOMADOR);
}

/** Monta o corpo do POST /api/v1/cte/emitir. Devolve { corpo }. */
function montarCorpo(d) {
	const c = d.cte;
	const e = d.empresa;
	const tipo = texto(c.TIPO_CTE);
	const tomador = texto(c.TOMADOR_RESPONSAVEL);
	const numero = int(c.NUMERO_CTE);
	const cct = String(int(c.ID_CTE) % 100000000).padStart(8, '0');

	const ide = {
		CFOP: so(c.CFOP), natOp: cortar(c.NATUREZA, 60) || 'PRESTACAO DE SERVICO DE TRANSPORTE', tpImp: int(c.TIPO_DACTE) === 1 ? '1' : '2', tpCTe: tipo,
		cMunEnv: so(c.COD_MUN_ENVIO), xMunEnv: cortar(c.NOME_MUN_ENVIO, 60), UFEnv: texto(c.UF_ENVIO).toUpperCase(), modal: '01', tpServ: texto(c.TIPO_SERV),
		cMunIni: so(c.COD_MUN_INI), xMunIni: cortar(c.NOME_MUN_INI, 60), UFIni: texto(c.UF_INI).toUpperCase(),
		cMunFim: so(c.COD_MUN_FIM), xMunFim: cortar(c.NOME_MUN_FIM, 60), UFFim: texto(c.UF_FIM).toUpperCase(),
		retira: texto(c.RETIRA) === 'S' ? '0' : '1', indIEToma: texto(c.IND_IE_TOMADOR),
	};
	if (tomador === '4') ide.toma4 = { toma: '4', ...montarParte(d.partes.toma, 'enderToma') };
	else ide.toma3 = { toma: tomador };

	const fone = so(e.TELEFONE);
	const corpo = {
		empresa_cnpj: so(e.CNPJ),
		ambiente: d.ambiente,
		numero: String(numero),
		serie: String(int(so(c.SERIE_NUM))),
		data_emissao: dataHoraBrasilia(d.agora || new Date()),
		ide,
		compl: { xObs: cortar([tipo === '3' ? texto(c.OBS_SUBSTITUICAO) : '', texto(c.OBSERVACOES)].filter(Boolean).join(' '), 2000) || undefined },
		emit: {
			IE: so(e.INSCRICAO), xNome: cortar(e.RAZAO_SOCIAL, 60), xFant: cortar(e.NOME_FANTASIA, 60) || undefined,
			enderEmit: {
				xLgr: cortar(e.ENDERECO, 255) || 'NAO INFORMADO', nro: cortar(e.NUMERO, 60) || 'S/N', xCpl: cortar(e.COMPLEMENTO, 60) || undefined,
				xBairro: cortar(e.BAIRRO, 60) || 'NAO INFORMADO', cMun: so(e.COD_CIDADE_IBGE), xMun: cortar(d.municipioEmpresa || e.CIDADE, 60),
				CEP: so(e.CEP).length === 8 ? so(e.CEP) : undefined, UF: texto(e.ESTADO).toUpperCase(), fone: fone.length >= 7 && fone.length <= 12 ? fone : undefined,
			},
			CRT: crtDaEmpresa(e),
		},
		rem: montarParte(d.partes.rem, 'enderReme'),
		exped: montarParte(d.partes.exped, 'enderExped'),
		receb: montarParte(d.partes.receb, 'enderReceb'),
		dest: montarParte(d.partes.dest, 'enderDest'),
	};
	// cCT = código do CT-e (como o desktop); igual ao número a SEFAZ recusa: aí o SysNF sorteia
	if (cct !== String(numero).padStart(8, '0')) corpo.codigo_numerico = cct;

	const vTPrest = r2(c.TOTAL_PRESTACAO_SERVICO);
	corpo.vPrest = { vTPrest, vRec: vTPrest };
	// A SEFAZ confere a soma dos componentes; complemento só de imposto vai com vTPrest zerado e sem componentes (desktop)
	if (vTPrest > 0) corpo.vPrest.Comp = d.composicao.map((x) => ({ xNome: cortar(x.DESCRICAO, 15) || 'FRETE', vComp: r2(x.VALOR) }));

	corpo.imp = { ICMS: montarIcms(c) };
	const ibsCbs = montarIbsCbs(d.ibscbs);
	if (ibsCbs) corpo.imp.IBSCBS = ibsCbs;
	corpo.imp.vTotDFe = totalDoDocumento(vTPrest, ibsCbs, corpo.data_emissao);

	if (tipo === '0' || tipo === '3') {
		const docs = montarDocumentos(d);
		const norm = {
			infCarga: {
				vCarga: r2(c.TOTAL_CARGA), proPred: cortar(c.PRODUTO_PREDOMINANTE, 60), xOutCat: cortar(c.OUTRAS_CARAC_CARGA, 30) || undefined,
				infQ: d.carga.map((q) => ({ cUnid: UNIDADES[unidadeDaCarga(q.UNIDADE)], tpMed: cortar(q.TIPO_MEDIDA, 20) || 'QUANTIDADE', qCarga: r4(q.QUANTIDADE) })),
			},
			infModal: { rodo: { RNTRC: so(d.rntrc) } },
		};
		if (docs.infNFe.length || docs.infOutros.length) norm.infDoc = { infNFe: docs.infNFe.length ? docs.infNFe : undefined, infOutros: docs.infOutros.length ? docs.infOutros : undefined };
		if (docs.emiDocAnt.length) norm.docAnt = { emiDocAnt: docs.emiDocAnt };
		if (tipo === '3') {
			const sub = d.documentos.find((x) => texto(x.TIPO_DOC).toUpperCase() === 'SUB' && chaveValida(x.CHAVE));
			if (sub) norm.infCteSub = { chCte: so(sub.CHAVE), indAlteraToma: tomadorMudou(c, d.substituido) ? '1' : undefined };
		}
		corpo.infCTeNorm = norm;
	}
	if (tipo === '1') corpo.infCteComp = [{ chCTe: so(d.complementado) }];
	return { corpo: limpar(corpo) };
}

/** Tira undefined, null, texto vazio, listas vazias e grupos sem nenhum campo (o SysNF também omite, mas o corpo fica legível). */
function limpar(v) {
	if (Array.isArray(v)) { const l = v.map(limpar).filter((x) => x !== undefined); return l.length ? l : undefined; }
	if (v && typeof v === 'object') {
		const o = {};
		for (const [k, x] of Object.entries(v)) { const y = limpar(x); if (y !== undefined) o[k] = y; }
		return Object.keys(o).length ? o : undefined;
	}
	if (v === null || v === undefined || (typeof v === 'string' && v === '')) return undefined;
	return v;
}

module.exports = { TIPOS_CTE, UNIDADES, unidadeDaCarga, COM_ANTERIOR, CST_ICMS, TOMADORES, documento, inscricao, montarParte, montarIcms, montarIbsCbs, montarDocumentos, conferirDados, montarCorpo, limpar, dataHoraBrasilia };
