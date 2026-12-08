/*
 * NFS-e pelo SysNF: monta o corpo da DPS (POST /api/v1/nfse/emitir) a partir dos dados do faturamento. Sem banco e sem
 * rede: recebe tudo já lido (nfse.js carrega) e devolve o objeto, o que permite testar cada regra isolada.
 *
 * Fonte no desktop: VENDAS/usysnfAPI.pas (TsysnfAPIMontador.montarJSON, montarTomador, montarValores, montarDescricao e
 * montarInfoComplementar), que por sua vez segue a uNFSeX. Diferença deliberada: sem o modelo personalizado de descrição
 * (param_nfse.DESCRICAO_SERVICO_PERSONALIZADA), a descrição junta a aplicação de TODOS os serviços; o desktop deixa só a do último.
 *
 * Entrada (dados):
 *   empresa   linha de empresas (CNPJ, REGIME_TRIBUT, COD_CIDADE_IBGE, CMC, TELEFONE, EMAIL, CNAE)
 *   param     linha de param_nfse (DESCRICAO_SERV, DESCRICAO_SERVICO_PERSONALIZADA, IMPRIMIR_TRIBUTOS_TOTALIZADOS,
 *             SOMAR_PRODUTOS_TOTAL, IMPRIME_OBSERVACOES, IMPRIME_INF_COMPLEMENTARES)
 *   nf        cad_nf do faturamento + EXIG_ISS e TIPO (transacoes), C_TRIB_NAC (tributacao_municipio), C_NBS, LISTA (lista de
 *             serviços) e SERIE_DPS (series.SERIE)
 *   tomador   { CNPJ (CPF/CNPJ), RAZAO_SOCIAL, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CEP, COD_CIDADE_IBGE }
 *   servicos  itens de mvto_servicos (+ APLICACAO, DESCRICAO_SERVICO, DADOS1..5 do cad_nf e IBSCBS: linha de mvto_servico_ibscbs)
 *   ibpt      { ALIQNAC, ALIQUOTAMUNICIPAL } da lista de serviços (ou null)
 *   pisCofins { reter, totalizaCsll } do primeiro serviço que tem alíquota de PIS/COFINS (ou null)
 *   ambiente  'homologacao' | 'producao'; numeroRps; agora (Date)
 */

// marcadores do modelo de descrição (dois » abrem uma seção; um » abre a variável)
const MARCA = '»»';
const VAR_MARCA = '»';
const SEC = {
	CABECALHO: `${MARCA}[CABECALHO]`, SERVICOS: `${MARCA}[SERVICOS]`, RODAPE: `${MARCA}[RODAPE]`, OBSERVACAO: `${MARCA}[OBSERVACAO]`, FIMLINHA: `${MARCA}[FIMDELINHA]`,
};
// itens da lista de serviços tratados como obra (cObra = 0000) e com operação "fornecimento" no IBS/CBS
const LISTA_OBRA = ['070201', '070202', '070401', '070501', '070502', '070601', '070602', '070701', '070801', '071701', '071901', '141403', '141404'];
const LISTA_FORNECIMENTO = ['100501', '150901', '171201', '250501'];
const MUNICIPIO_DEDUCAO_PERCENTUAL = '4104303';
const MUNICIPIO_SEM_IM = '4115200';

const so = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();
const num = (v) => Number(v) || 0;

const semAcentos = (v) => String(v ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '');
const somenteAscii = (v) => [...String(v ?? '')].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126).join('');
/** Acentos, caracteres especiais e corte, como a uNFSeX faz com nome, endereço e bairro do tomador. */
const limparTexto = (v, tamanho) => somenteAscii(semAcentos(v)).slice(0, tamanho).trim();

/** Número como texto com ponto decimal e duas casas (ex.: "123.45"). */
const valorJson = (v) => (Math.round((num(v) + Number.EPSILON) * 100) / 100).toFixed(2);
/** Valor em reais no formato do Brasil (ex.: 1.234,56). */
const valorBr = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** RoundTo5 da uNFSeX: arredonda para cima quando o dígito seguinte é >= 5 (não "para o par"). */
function arredondar5(v, casas = 2) {
	const f = 10 ** casas;
	return v >= 0 ? Math.floor(v * f + 0.5 + 0.0000001) / f : -Math.floor(-v * f + 0.5 + 0.0000001) / f;
}

/** Data e hora de Brasília (UTC-3) em ISO, menos 1 minuto (o ADN recusa data futura). */
function agoraBrasilia(agora) {
	const d = new Date(agora.getTime() - 60000 - 3 * 3600000);
	return { dataHora: `${d.toISOString().slice(0, 19)}-03:00`, data: d.toISOString().slice(0, 10) };
}

const linhas = (t) => String(t ?? '').split(/\r\n|\r|\n/);

/** Percentual aproximado de tributos do optante: (IBS estadual + IBS municipal + CBS) / total dos serviços * 100. */
function percentualIbsCbs(dados) {
	const total = num(dados.nf.TOTAL_SERVICOS);
	if (!total) return 0;
	const soma = dados.servicos.reduce((s, x) => s + num(x.IBSCBS && x.IBSCBS.VALOR_IBS_ESTADUAL) + num(x.IBSCBS && x.IBSCBS.VALOR_IBS_MUNICIPAL) + num(x.IBSCBS && x.IBSCBS.VALOR_CBS), 0);
	return (soma / total) * 100;
}

/** Tributos aproximados (IBPT): texto da nota e valores federal/municipal. Mesmo cálculo da uNFSeX. */
function tributosAproximados(dados) {
	const { nf, param, ibpt } = dados;
	let valorServ = num(nf.TOTAL_SERVICOS);
	if (param.SOMAR_PRODUTOS_TOTAL === 'S') valorServ += num(nf.TOTAL_PRODUTOS);
	let totFed = 0; let totMun = 0; let usarIbpt = false;
	if (texto(nf.TIPO) === 'V') {
		if (ibpt) {
			usarIbpt = true;
			totFed = (valorServ * num(ibpt.ALIQNAC)) / 100;
			totMun = (valorServ * num(ibpt.ALIQUOTAMUNICIPAL)) / 100;
		} else {
			totFed += num(nf.INSS) + num(nf.IRRF);
			totMun += num(nf.INSS) + num(nf.IRRF);
		}
	}
	let textoTotal;
	if (usarIbpt) {
		let pctFed = valorServ ? (100 * totFed) / valorServ : 0;
		const pctMun = valorServ ? (100 * totMun) / valorServ : 0;
		if (param.IMPRIMIR_TRIBUTOS_TOTALIZADOS === 'S') {
			pctFed = valorServ ? (100 * (totFed + totMun)) / valorServ : 0;
			textoTotal = `Valor aproximado total dos tributos R$${valorBr(totFed + totMun)} (${valorBr(pctFed)}%)`;
		} else {
			textoTotal = `Valor aproximado total dos tributos federais R$${valorBr(totFed)} (${valorBr(pctFed)}%) Fonte IBPT; \\n`
				+ `Valor aproximado total dos tributos municipais R$${valorBr(totMun)} (${valorBr(pctMun)}%) Fonte IBPT`;
		}
	} else {
		const pct = valorServ ? (100 * totFed) / valorServ : 0;
		textoTotal = `Valor aproximado total dos tributos R$${valorBr(totFed)} (${valorBr(pct)}%)`;
	}
	return { textoTotal, totFed, totMun };
}

/** Variáveis do modelo de descrição (as mesmas da uNFSeX): »D6, »S4, »X3, »S6, »A1..»A11. */
function substituirVariaveis(linha, reg, trib, nf) {
	const obs = String(nf.OBSERVACOES ?? '').replace(/\r/g, '').replace(/\n/g, SEC.FIMLINHA);
	const valores = {
		D6: texto(reg.DESCRICAO_SERVICO), S4: texto(reg.APLICACAO), X3: texto(reg.COMPLEMENTO), S6: '',
		A1: texto(reg.DADOS1), A2: texto(reg.DADOS2), A3: texto(reg.DADOS3), A4: texto(reg.DADOS4), A5: texto(reg.DADOS5),
		A6: valorBr(reg.TOTAL), A7: obs, A8: trib.textoTotal, A9: valorBr(trib.totFed + trib.totMun), A10: valorBr(trib.totFed), A11: valorBr(trib.totMun),
	};
	// o código mais longo primeiro (A10 antes de A1)
	const padrao = new RegExp(`${VAR_MARCA}(${Object.keys(valores).sort((a, b) => b.length - a.length).join('|')})`, 'g');
	return linha.replace(padrao, (m, k) => valores[k]).split(SEC.FIMLINHA).join(';').replace(/&/g, 'E');
}

const modeloPersonalizado = (param) => param.DESCRICAO_SERVICO_PERSONALIZADA === 'S' && texto(param.DESCRICAO_SERV).length > 0;

/** Lê as linhas de uma seção do modelo (CABECALHO, SERVICOS, RODAPE ou OBSERVACAO) substituindo as variáveis pelo registro. */
function secaoDoModelo(modelo, inicio, reg, trib, nf) {
	let saida = '';
	let imprime = false;
	for (const linha of linhas(modelo)) {
		const t = linha.trim();
		if (t === inicio) { imprime = true; continue; }
		if (t === SEC.FIMLINHA) { saida += ';'; continue; }
		if ([SEC.CABECALHO, SEC.SERVICOS, SEC.RODAPE, SEC.OBSERVACAO].includes(t)) imprime = false;
		if (imprime) saida += substituirVariaveis(linha, reg, trib, nf);
	}
	return saida;
}

/** Descrição do serviço (até 2000 caracteres, ASCII; "\n" literal separa as linhas, como o ACBr). */
function montarDescricao(dados, trib) {
	const { param, servicos, nf } = dados;
	let descricao = '';
	if (modeloPersonalizado(param)) {
		const modelo = param.DESCRICAO_SERV;
		descricao += secaoDoModelo(modelo, SEC.CABECALHO, servicos[0], trib, nf);
		for (const s of servicos) descricao += `${secaoDoModelo(modelo, SEC.SERVICOS, s, trib, nf)};`;
		// o rodapé usa os dados do ÚLTIMO item (a uNFSeX lê o registro após o fim da tabela)
		descricao += secaoDoModelo(modelo, SEC.RODAPE, servicos[servicos.length - 1], trib, nf);
	} else {
		descricao = servicos.map((s) => `${semAcentos(texto(s.APLICACAO)).trim().replace(/&/g, 'E')};`).join('');
	}
	return somenteAscii(semAcentos(descricao).trim().replace(/;/g, '\\n').slice(0, 2000));
}

/** Informações complementares (até 2000 caracteres, ASCII, numa linha só). */
function montarInfoComplementar(dados, trib) {
	const { param, servicos, nf } = dados;
	let r;
	if (modeloPersonalizado(param)) {
		r = secaoDoModelo(param.DESCRICAO_SERV, SEC.OBSERVACAO, servicos[servicos.length - 1], trib, nf);
	} else {
		let obs = '';
		let inf = '';
		if (param.IMPRIME_OBSERVACOES === 'S' && texto(nf.OBSERVACOES)) {
			obs = semAcentos(String(nf.OBSERVACOES).replace(/\r/g, '').replace(/\n/g, ';')).replace(/,/g, '');
		}
		if (param.IMPRIME_INF_COMPLEMENTARES === 'S') {
			const ultimo = servicos[servicos.length - 1];
			inf = [1, 2, 3, 4, 5].map((i) => texto(ultimo[`DADOS${i}`])).filter(Boolean).join('\r');
		}
		r = `${obs}\r${inf}`;
	}
	return somenteAscii(semAcentos(r).replace(/\r/g, ' ').replace(/\n/g, ' ').trim()).slice(0, 2000);
}

/** Tomador (grupo opcional): o endereço gravado na nota tem prioridade sobre o do cadastro (CEP > 00000-000). */
function montarTomador(dados) {
	const { nf, tomador } = dados;
	const usaNota = texto(nf.CEP_CLI_FOR) > '00000-000';
	const pegar = (campoNota, campoCadastro) => (usaNota ? nf[campoNota] : tomador[campoCadastro]);
	const doc = so(tomador.CNPJ);
	if (doc.length !== 11 && doc.length !== 14) return null;
	const endereco = {
		logradouro: limparTexto(pegar('ENDERECO_CLI_FOR', 'ENDERECO'), 60) || 'NAO INFORMADO',
		numero: limparTexto(pegar('NUMERO_CLI_FOR', 'NUMERO'), 60) || 'S/N',
	};
	const compl = limparTexto(pegar('COMPLEMENTO_CLI_FOR', 'COMPLEMENTO'), 60);
	if (compl) endereco.complemento = compl;
	endereco.bairro = limparTexto(pegar('BAIRRO_CLI_FOR', 'BAIRRO'), 60) || 'NAO INFORMADO';
	endereco.municipio_ibge = String(Math.trunc(num(tomador.COD_CIDADE_IBGE)));
	endereco.cep = so(pegar('CEP_CLI_FOR', 'CEP'));
	return { documento: doc, nome: limparTexto(tomador.RAZAO_SOCIAL, 60), endereco };
}

/** Valores: serviços, descontos, ISS, retenções federais e total aproximado de tributos. */
function montarValores(dados, aliqFed, aliqMun) {
	const { nf, empresa, servicos, pisCofins } = dados;
	const total = num(nf.TOTAL_SERVICOS); const base = num(nf.BASE_ISSQN); const issRet = num(nf.ISSQN_RETIDO); const iss = num(nf.ISSQN);
	const inss = num(nf.INSS); const irrf = num(nf.IRRF); const pis = num(nf.PIS_DEST); const cofins = num(nf.COFINS_DEST); const csll = num(nf.CSLL_DEST);
	const ded = num(nf.DEDUCOES_ISS);
	const benef = texto(nf.CODIGO_BENEFICIO_MUNICIPIO);
	const credor = String(Math.trunc(num(nf.COD_IBGE_MUNICIPIO_CREDOR_ISS)));
	const optante = empresa.REGIME_TRIBUT !== 'N';
	const descontos = servicos.reduce((s, x) => s + num(x.VALOR_DESCONTO), 0);

	// alíquota do ISS: o ISS retido tem prioridade sobre o ISS normal
	let aliq = 0;
	if (issRet > 0 && base !== 0) aliq = arredondar5((issRet / base) * 100, 2);
	else if (iss > 0 && base !== 0) aliq = arredondar5((iss / base) * 100, 2);

	const resp = nf.RESP_RETENCAO_ISS;
	const retido = (resp === 'T' || resp === 'P') && issRet > 0;

	// exigibilidade: EX tributável; EP exportação; IM imunidade; demais, não incidência (se não cobra ISS)
	const exig = texto(nf.EXIG_ISS).toUpperCase();
	let tipoIss;
	if (exig === 'EP') tipoIss = 'exportacao';
	else if (exig === 'IM') tipoIss = 'imunidade';
	else if (['NI', 'IS', 'SJ', 'SA'].includes(exig) && iss <= 0 && issRet <= 0) tipoIss = 'nao_incidencia';
	else tipoIss = 'tributavel'; // nota que cobra ISS é exigível, ainda que a transação esteja como "não incidência" (o IPM recusa L1014)

	const valores = { servicos: valorJson(total) };
	if (descontos > 0) valores.desconto_incondicionado = valorJson(descontos);

	const pctBen = benef && ded > 0 && total !== 0 ? arredondar5((ded / total) * 100, 2) : 0;
	if (!benef && ded > 0 && total !== 0) {
		valores.deducao = credor === MUNICIPIO_DEDUCAO_PERCENTUAL ? { percentual: valorJson(arredondar5((ded / total) * 100, 2)) } : { valor: valorJson(ded) };
	}

	valores.iss = { tipo: tipoIss, retencao: retido ? 'retido_tomador' : 'nao_retido' };
	if (aliq > 0) valores.iss.aliquota = valorJson(aliq); // o SysNF ignora a alíquota de prestador não optante
	if (benef && pctBen > 0) valores.iss.beneficio_municipal = { numero: benef, percentual_reducao: valorJson(pctBen) };

	valores.retencoes = { contribuicao_previdenciaria: valorJson(inss), irrf: valorJson(irrf) };
	if (pis > 0 || cofins > 0 || csll > 0) {
		const reter = pisCofins ? pisCofins.reter : '';
		const totalizaCsll = pisCofins ? pisCofins.totalizaCsll : '';
		// tipo de retenção PIS/COFINS/CSLL (tpRetPisCofins): mesma tabela da uNFSeX
		let tipoRet = '0';
		if (reter === 'S') {
			const p = pis > 0; const c = cofins > 0; const s = csll > 0;
			if (p && c && s) tipoRet = '3';
			else if (p && c && !s) tipoRet = '0';
			else if (p && !c && !s) tipoRet = '5';
			else if (!p && c && !s) tipoRet = '6';
			else if (!p && !c && s) tipoRet = '8';
			else if (p && !c && s) tipoRet = '9';
			else if (!p && c && s) tipoRet = '7';
		}
		const aliqPis = total ? arredondar5((pis / total) * 100, 2) : 0;
		const aliqCofins = total ? arredondar5((cofins / total) * 100, 2) : 0;
		const retCsll = totalizaCsll === 'S' ? pis + cofins + csll : csll;
		if (retCsll > 0) valores.retencoes.csll = valorJson(retCsll);
		valores.retencoes.pis_cofins = {
			cst: '01', base_calculo: valorJson(total), aliquota_pis: valorJson(aliqPis), aliquota_cofins: valorJson(aliqCofins),
			valor_pis: valorJson(pis), valor_cofins: valorJson(cofins), tipo_retencao: tipoRet,
		};
	}

	if (optante) valores.total_tributos = { tipo: 'simples_nacional', percentual: valorJson(arredondar5(percentualIbsCbs(dados), 2)) };
	else if (aliqFed !== 0 && aliqMun !== 0) valores.total_tributos = { tipo: 'percentual', federal: valorJson(aliqFed), estadual: '0', municipal: valorJson(aliqMun) };
	else valores.total_tributos = { tipo: 'valor', federal: '0', estadual: '0', municipal: '0' };
	return valores;
}

/** Grupo IBS/CBS: só quando o item tem situação e classificação tributárias (regra da uNFSeX). null = não envia. */
function montarIbsCbs(dados, cTribNac) {
	const item = dados.servicos[0] && dados.servicos[0].IBSCBS;
	if (!item) return null;
	const cst = so(texto(item.SITUACAO_TRIBUTARIA_IBSCBS));
	const classe = so(item.CLASSIFICACAO_TRIBUTARIA_IBSCBS);
	if (!texto(item.SITUACAO_TRIBUTARIA_IBSCBS) || !classe) return null;
	const g = { indicador_operacao: '050101', cst, classificacao_tributaria: classe };
	if (LISTA_FORNECIMENTO.includes(cTribNac)) g.tipo_operacao = '1';
	g.consumidor_final = texto(dados.nf.PARA_CONSUMO).toUpperCase() === 'S'; // indFinal (IPM)
	const difUf = num(item.DIFERIMENTO_IBS_ESTADUAL); const difMun = num(item.DIFERIMENTO_IBS_MUNICIPAL); const difCbs = num(item.DIFERIMENTO_CBS);
	if (difUf > 0 || difMun > 0 || difCbs > 0) g.diferimento = { estadual: valorJson(difUf), municipal: valorJson(difMun), cbs: valorJson(difCbs) };
	return g;
}

/** Corpo da DPS. Lança Error com a lista de problemas dos dados do cadastro que a nota não pode emitir sem. */
function montarDps(dados) {
	const { empresa, nf, ibpt } = dados;
	const cnpj = so(empresa.CNPJ);
	const optante = empresa.REGIME_TRIBUT !== 'N';
	const codigoMun = texto(empresa.COD_CIDADE_IBGE);
	const serie = texto(nf.SERIE_DPS) || '1';
	const credor = Math.trunc(num(nf.COD_IBGE_MUNICIPIO_CREDOR_ISS));
	const munPrestacao = credor > 0 ? String(credor) : codigoMun;
	const cTribNac = so(nf.C_TRIB_NAC);
	const nbs = so(nf.C_NBS);
	const cTribMun = texto(nf.CODIGO_SERVICO_MUNICIPIO);
	const data = agoraBrasilia(dados.agora);

	const trib = tributosAproximados(dados);
	const descricao = montarDescricao(dados, trib);
	const infoCompl = montarInfoComplementar(dados, trib);
	// IBPT em percentual (não optante): federal e municipal da tabela, só em operação de venda
	const aliqFed = ibpt && texto(nf.TIPO) === 'V' ? num(ibpt.ALIQNAC) : 0;
	const aliqMun = ibpt && texto(nf.TIPO) === 'V' ? num(ibpt.ALIQUOTAMUNICIPAL) : 0;

	const prestador = { cnpj, municipio_ibge: codigoMun };
	// a uNFSeX não envia a inscrição municipal em Maringá (4115200)
	if (codigoMun !== MUNICIPIO_SEM_IM && texto(empresa.CMC) !== '0') {
		const im = semAcentos(empresa.CMC).replace(/[,./\- ]/g, '').trim();
		if (im) prestador.inscricao_municipal = im;
	}
	if (so(empresa.TELEFONE)) prestador.telefone = so(empresa.TELEFONE);
	if (texto(empresa.EMAIL)) prestador.email = somenteAscii(texto(empresa.EMAIL));
	if (so(empresa.CNAE).length === 7 && so(empresa.CNAE) !== '0000000') prestador.cnae = so(empresa.CNAE); // o IPM exige; no Padrão Nacional a API ignora
	if (optante) { prestador.optante_simples = 'me_epp'; prestador.regime_apuracao_sn = '1'; } else prestador.optante_simples = 'nao_optante';

	const servico = { municipio_prestacao_ibge: munPrestacao, codigo_trib_nacional: cTribNac };
	// código de tributação municipal: opcional; em branco não vai (preenchido com código que o município não administra o ADN rejeita, E0314)
	if (cTribMun) servico.codigo_trib_municipal = cTribMun;
	if (nbs) servico.codigo_nbs = nbs;
	servico.descricao = descricao;
	if (infoCompl) servico.informacoes_complementares = infoCompl;
	if (LISTA_OBRA.includes(cTribNac)) servico.codigo_obra = '0000';

	const corpo = {
		ambiente: dados.ambiente,
		rps: { serie, numero: String(dados.numeroRps), data_emissao: data.dataHora, competencia: data.data },
		prestador,
	};
	const tomador = montarTomador(dados);
	if (tomador) corpo.tomador = tomador;
	corpo.servico = servico;
	corpo.valores = montarValores(dados, aliqFed, aliqMun);
	const ibs = montarIbsCbs(dados, cTribNac);
	if (ibs) corpo.ibs_cbs = ibs;
	return corpo;
}

/** Problemas dos dados que impedem a emissão (lista vazia = pode emitir). */
function conferirDados(dados) {
	const erros = [];
	const { empresa, nf } = dados;
	if (so(empresa.CNPJ).length !== 14) erros.push('O CNPJ da empresa precisa ter 14 dígitos.');
	if (!(Number(so(empresa.COD_CIDADE_IBGE)) > 0)) erros.push('O código IBGE do município da empresa não está preenchido.');
	if (!so(nf.C_TRIB_NAC)) erros.push('O faturamento não tem o código de tributação nacional do serviço (tributação do município).');
	if (!dados.servicos.length) erros.push('O faturamento não tem serviços.');
	if (!(num(nf.TOTAL_SERVICOS) > 0)) erros.push('O total dos serviços do faturamento está zerado.');
	return erros;
}

module.exports = {
	SEC, MARCA, LISTA_OBRA, LISTA_FORNECIMENTO,
	montarDps, conferirDados, montarDescricao, montarInfoComplementar, montarTomador, montarValores, montarIbsCbs, tributosAproximados,
	arredondar5, valorJson, valorBr, limparTexto, semAcentos, somenteAscii, agoraBrasilia,
};
