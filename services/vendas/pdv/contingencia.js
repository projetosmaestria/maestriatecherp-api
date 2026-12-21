const trib = require('../../fiscal/tributacao');
const sysnf = require('../../fiscal/sysnf');
const payload = require('../../fiscal/sysnf/nfe_payload');
const c = require('../conferencia/comum');
const regras = require('./regras');
const fiscal = require('./fiscal');

/*
 * NFC-e em contingência offline do SAX PDV (etapa 7b, decisões de 19/12/2026). Sem conexão, a estação monta a NFC-e
 * (tpEmis 9) com a tributação pronta de cada produto que veio na carga, assina com o certificado A1 importado nela
 * (guardado criptografado pelo Windows; o SAX não guarda certificado nem CSC), imprime o DANFCE "EMITIDA EM
 * CONTINGÊNCIA" e guarda a venda na fila. Quando a conexão volta, a venda chega aqui com o número, a chave e o XML
 * assinado: a API grava a venda com esse número (série exclusiva da estação), guarda o XML e manda ao SysNF
 * (sysnf.nfce.transmitirContingencia), que transmite à SEFAZ. O prazo para transmitir é de 24 horas.
 *
 * Aqui: os dados fiscais da carga (emitente, série, QR Code, responsável técnico) e a tributação por produto; a
 * conferência do que a estação mandou; a gravação dos dados da NFC-e na nota.
 */

/** Tratamentos de ICMS que a estação calcula sem conexão (os demais exigem a venda online). */
const ICMS_OFFLINE = ['00', '20', '40', '41', '50', '60', '102', '103', '300', '400', '500'];
const CST_PIS_COFINS_OFFLINE = ['01', '02', '04', '05', '06', '07', '08', '09', '49', '99'];

const so = (v) => String(v ?? '').replace(/\D/g, '');

/** Lê uma tag simples do XML (sem namespace). */
function tag(xml, nome) {
	const m = String(xml || '').match(new RegExp(`<${nome}(?:\\s[^>]*)?>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${nome}>`));
	return m ? m[1].trim().replace(/&amp;/g, '&') : '';
}

/**
 * URLs do QR Code e da consulta e o responsável técnico, tirados do XML de uma NFC-e autorizada (o leiaute que a SEFAZ
 * já aceitou para esta empresa). Devolve null quando o XML não tem o grupo infNFeSupl.
 */
function dadosDoXmlAutorizado(xml) {
	const qr = tag(xml, 'qrCode');
	const urlChave = tag(xml, 'urlChave');
	if (!qr || !urlChave) return null;
	const resp = tag(xml, 'infRespTec');
	return {
		qrcode_url: qr.split('?')[0], url_chave: urlChave,
		resp_tec: resp ? { cnpj: so(tag(resp, 'CNPJ')), contato: tag(resp, 'xContato'), email: tag(resp, 'email'), fone: so(tag(resp, 'fone')) } : null,
	};
}

/**
 * Endereços do QR Code e do responsável técnico: a rota de configuração do SysNF (docs/sysnf/nfce_contingencia.md) e,
 * enquanto ela não existe, a última NFC-e autorizada da empresa no mesmo ambiente.
 */
async function enderecosDoQrCode(filial, cnpj, ambiente, { http, env } = {}) {
	try {
		const cfg = await fiscal.configuracao(filial);
		if (cfg && cfg.url) {
			const r = await sysnf.cliente.requisitar(cfg, { caminho: `/api/v1/emitentes/${cnpj}/nfce/contingencia`, comEmitente: false, http, env: env || process.env });
			const d = r.dados || {};
			if (d.qrcode_url && d.url_chave) {
				return { qrcode_url: c.texto(d.qrcode_url), url_chave: c.texto(d.url_chave), resp_tec: d.resp_tec || null, origem: 'sysnf' };
			}
		}
	} catch (e) { /* SysNF sem a rota ou fora do ar: usa a última nota autorizada */ }
	const l = await c.primeira(`SELECT X.XML_NFE FROM ${c.PRI()}.cad_nf N JOIN ${c.PRI()}.series S ON S.CODIGO = N.SERIE
		JOIN ${c.PRI()}.xml_fatur X ON X.FATUR = N.CODIGO
		WHERE N.FILIAL = :f AND TRIM(S.MODELO) = '65' AND N.SITUACAO_NFE = 'A' AND N.AMBIENTE_NFE = :a AND X.XML_NFE LIKE '%<qrCode>%'
		ORDER BY N.CODIGO DESC LIMIT 1`, { f: filial, a: ambiente });
	const d = l ? dadosDoXmlAutorizado(l.XML_NFE) : null;
	return d ? { ...d, origem: 'ultima_nfce' } : null;
}

/**
 * Dados fiscais da carga para a estação que emite NFC-e: { disponivel, motivo?, ambiente, emitente, serie, qrcode_url,
 * url_chave, resp_tec, prazo_horas }. Sem SysNF, sem série ou sem os endereços do QR Code, a contingência não fica
 * disponível (a estação vende só com conexão) e `motivo` diz o que falta.
 */
async function dadosFiscais(filial, est, opcoes = {}) {
	const indisponivel = (motivo) => ({ disponivel: false, motivo });
	if (!est || est.documento !== 'NFCE' || !est.serie_nfce) return indisponivel('A estação não emite NFC-e.');
	if (!(await fiscal.emiteNfce(filial))) return indisponivel(fiscal.MSG_SEM_SYSNF);
	const emp = await c.primeira(`SELECT E.CNPJ, E.INSCRICAO, E.RAZAO_SOCIAL, E.NOME_FANTASIA, E.ENDERECO, E.NUMERO, E.COMPLEMENTO, E.BAIRRO, E.CEP, E.ESTADO,
			E.COD_CIDADE_IBGE, E.TELEFONE, E.REGIME_TRIBUT, COALESCE(M.NOME, E.CIDADE) AS CIDADE
		FROM ${c.PRI()}.empresas E LEFT JOIN ${c.PUB()}.municipios M ON M.CODIGO_IBGE = E.COD_CIDADE_IBGE WHERE E.FILIAL = :f`, { f: filial });
	const param = await c.primeira(`SELECT AMBIENTE, DESCRICAO_PROD FROM ${c.PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: filial });
	if (!emp || !param) return indisponivel('A empresa não tem os parâmetros de NFC-e (param_nfe).');
	const serie = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, SERIE, ULT_NF FROM ${c.PRI()}.series WHERE CODIGO = :s`, { s: est.serie_nfce.codigo });
	if (!serie || !(Number(so(serie.SERIE)) >= 0) || !so(serie.SERIE)) return indisponivel('A série da NFC-e da estação precisa ter o número da série (Cadastros > Séries).');
	const problemas = [];
	if (!payload.cnpjValido(emp.CNPJ)) problemas.push('o CNPJ da empresa é inválido');
	if (!so(emp.INSCRICAO)) problemas.push('a inscrição estadual da empresa não está preenchida');
	if (!/^[A-Za-z]{2}$/.test(c.texto(emp.ESTADO)) || !(Number(emp.COD_CIDADE_IBGE) > 0)) problemas.push('a UF e o código IBGE do município da empresa precisam estar preenchidos');
	if (problemas.length) return indisponivel(`Para a contingência, ${problemas.join('; ')}.`);
	const ambiente = Number(param.AMBIENTE) === 1 ? 1 : 2;
	const urls = await enderecosDoQrCode(filial, so(emp.CNPJ), ambiente, opcoes);
	if (!urls) return indisponivel('Emita ao menos uma NFC-e com conexão nesta empresa antes de usar a contingência (o endereço do QR Code da SEFAZ vem dela).');
	return {
		disponivel: true, ambiente, prazo_horas: 24,
		emitente: {
			cnpj: so(emp.CNPJ), ie: so(emp.INSCRICAO), razao_social: c.cortar(emp.RAZAO_SOCIAL, 60), nome_fantasia: c.cortar(emp.NOME_FANTASIA, 60),
			logradouro: c.cortar(emp.ENDERECO, 60), numero: c.cortar(emp.NUMERO, 60) || 'S/N', complemento: c.cortar(emp.COMPLEMENTO, 60), bairro: c.cortar(emp.BAIRRO, 60),
			codigo_municipio: String(so(emp.COD_CIDADE_IBGE)), municipio: c.cortar(emp.CIDADE, 60), uf: c.texto(emp.ESTADO).toUpperCase(), cep: so(emp.CEP),
			telefone: so(emp.TELEFONE), crt: payload.crtDaEmpresa(emp),
		},
		serie: { codigo: Number(serie.CODIGO), nome: c.texto(serie.NOME), numero: Number(so(serie.SERIE)) || 0, ultimo_numero: Number(serie.ULT_NF) || 0 },
		qrcode_url: urls.qrcode_url, url_chave: urls.url_chave, resp_tec: urls.resp_tec,
		descricao_modelo: c.texto(param.DESCRICAO_PROD),
	};
}

/** Problema que impede a NFC-e em contingência do produto (null = pode). Mesmas regras da emissão (nfe_payload.conferirDados). */
function problemaDaTributacao(t, crt) {
	if (t.ncm.length !== 8) return 'sem NCM de 8 dígitos na classificação fiscal';
	if (t.cfop.length !== 4) return 'sem CFOP na regra da transação';
	if (!payload.CFOP_NFCE.includes(t.cfop)) return `o CFOP ${t.cfop} não é aceito na NFC-e`;
	if (!t.icms.trat) return 'sem CST/CSOSN do ICMS';
	if (t.icms.trat.length === 3 && !payload.simples(crt)) return `CSOSN ${t.icms.trat} em empresa de Regime Normal`;
	if (t.icms.trat.length === 2 && payload.simples(crt)) return `CST ${t.icms.trat} em empresa do Simples Nacional`;
	if (!ICMS_OFFLINE.includes(t.icms.trat)) return `o tratamento ${t.icms.trat} do ICMS não é calculado sem conexão`;
	if (t.icms.diferimento > 0) return 'ICMS com diferimento não é calculado sem conexão';
	if (!CST_PIS_COFINS_OFFLINE.includes(t.pis.cst) || !CST_PIS_COFINS_OFFLINE.includes(t.cofins.cst)) return `o CST ${t.pis.cst}/${t.cofins.cst} de PIS/COFINS não é calculado sem conexão`;
	return null;
}

/**
 * Tributação pronta de cada produto para a NFC-e em contingência: o cálculo de impostos da API (o mesmo da venda) para
 * uma unidade, para o cliente padrão (consumidor final, presencial) na transação da estação. A estação aplica as
 * alíquotas ao valor de cada item. Devolve Map produto → { ncm, cest, cbenef, cfop, sem_gtin, descricao, icms, pis,
 * cofins } ou { erro } (o produto não entra na venda sem conexão).
 */
async function tributacaoDosProdutos({ filial, transacao, cliente, crt, modeloDescricao, cad }) {
	const r = new Map();
	if (!cad.length) return r;
	const codigos = cad.map((p) => Number(p.CODIGO));
	const fiscais = new Map((await c.consultar(`SELECT P.CODIGO, P.DESCRICAO, P.DESCR_REDUZ, P.APLICACAO, P.NUM_FABRICANTE, P.NUM_ORIGINAL, P.OUTRO_COD,
			P.PRODUTO_SEM_GTIN, P.CEST, P.CBENEF_PROD, CF.NCM
		FROM ${c.PUB()}.cad_prod P LEFT JOIN ${c.PUB()}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL WHERE P.CODIGO IN (:codigos)`, { codigos }))
		.map((x) => [Number(x.CODIGO), x]));
	for (let i = 0; i < codigos.length; i += trib.LIMITE_ITENS || 500) {
		const lote = codigos.slice(i, i + (trib.LIMITE_ITENS || 500));
		let calc;
		try {
			calc = await trib.calcular({
				empresa_id: filial, cliente_id: cliente, transacao, consumidor_final: 'S', presenca: 1,
				produtos: lote.map((p, k) => ({ sequencia: k + 1, produto: p, quantidade: 1, valor_unitario: 100 })),
			});
		} catch (e) {
			const motivo = (e && e.detalhes && e.detalhes[0]) || (e && e.message) || 'cálculo de impostos indisponível';
			for (const p of lote) r.set(p, { erro: `Sem tributação para a contingência: ${motivo}.` });
			continue;
		}
		const itens = (calc.produtos && calc.produtos.itens) || [];
		lote.forEach((p, k) => {
			const it = itens[k] || {};
			const f = fiscais.get(p) || {};
			const icms = it.icms || {};
			const t = {
				ncm: so(f.NCM), cest: /^\d{7}$/.test(so(f.CEST)) ? so(f.CEST) : '', cbenef: c.texto(f.CBENEF_PROD),
				cfop: so(it.cfop && it.cfop.cfop), sem_gtin: c.texto(f.PRODUTO_SEM_GTIN) === 'S',
				descricao: payload.descricaoDoProduto(modeloDescricao, { PRODUTO: p, ...f, DESCRICAO: f.DESCRICAO }),
				icms: {
					orig: c.texto(icms.origem) || '0', trat: c.texto(icms.tratamento), aliquota: regras.num(icms.aliquota),
					reducao: regras.num(icms.reducao), diferimento: regras.num(icms.diferimento), fcp: regras.num(it.fcp && it.fcp.aliquota),
				},
				pis: { cst: c.texto(it.pis && it.pis.cst).padStart(2, '0'), aliquota: regras.num(it.pis && it.pis.aliquota) },
				cofins: { cst: c.texto(it.cofins && it.cofins.cst).padStart(2, '0'), aliquota: regras.num(it.cofins && it.cofins.aliquota) },
			};
			const problema = problemaDaTributacao(t, crt);
			r.set(p, problema ? { erro: `Sem NFC-e em contingência: ${problema}.` } : t);
		});
	}
	return r;
}

// ------------------------------------------------------------------ venda recebida da estação

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda). */
function digitoDaChave(chave43) {
	let soma = 0;
	let peso = 2;
	for (let i = chave43.length - 1; i >= 0; i -= 1) {
		soma += Number(chave43[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	return resto < 2 ? 0 : 11 - resto;
}

/**
 * Confere a NFC-e em contingência que a estação mandou: chave (CNPJ da empresa, modelo 65, série e número da estação,
 * tpEmis 9 e dígito), o XML assinado com a mesma chave e o total igual ao da venda. Lança ErroPdv 422 com a lista.
 */
function conferirNfce(nfce, { cnpj, serieNumero, total, ambiente }) {
	const erros = [];
	const k = nfce.chave;
	if (k.slice(6, 20) !== so(cnpj)) erros.push('a chave é de outro CNPJ');
	if (k.slice(20, 22) !== '65') erros.push('a chave não é de NFC-e (modelo 65)');
	if (Number(k.slice(22, 25)) !== Number(serieNumero)) erros.push(`a série da chave (${Number(k.slice(22, 25))}) não é a da estação (${serieNumero})`);
	if (Number(k.slice(25, 34)) !== nfce.numero) erros.push('o número da chave não é o da NFC-e');
	if (k[34] !== '9') erros.push('a chave não é de contingência offline (tpEmis 9)');
	if (digitoDaChave(k.slice(0, 43)) !== Number(k[43])) erros.push('o dígito verificador da chave não confere');
	const x = nfce.xml;
	if (!x.includes(`Id="NFe${k}"`)) erros.push('o XML não é desta chave');
	if (tag(x, 'tpEmis') !== '9') erros.push('o XML não é de contingência offline');
	if (ambiente && tag(x, 'tpAmb') !== String(ambiente)) erros.push(`o ambiente do XML (${tag(x, 'tpAmb')}) não é o da empresa (${ambiente})`);
	if (!/<Signature[\s>]/.test(x) || !tag(x, 'DigestValue')) erros.push('o XML não está assinado');
	if (!tag(x, 'qrCode')) erros.push('o XML não tem o QR Code');
	const vnf = Number(tag(x, 'vNF'));
	if (!(Math.abs(vnf - Number(total)) <= 0.01)) erros.push(`o total do XML (${vnf}) não é o da venda (${total})`);
	if (erros.length) throw new regras.ErroPdv(422, 'nfce_contingencia_invalida', `A NFC-e em contingência não confere: ${erros.join('; ')}.`, { erros });
}

/** Grava na nota os dados da NFC-e em contingência (na transação da venda): chave, tpEmis 9, hora da contingência e o XML. */
async function gravarNaNota(t, nota, nfce, ambiente) {
	await c.executar(`UPDATE ${c.PRI()}.cad_nf SET CHAVE_NFE = :chave, EMISSAO_NFE = 9, DATA_HORA_CONTINGENCIA = :dh, SITUACAO_NFE = 'P',
			DIGEST_VALUE_NFE = :digest, AMBIENTE_NFE = :amb, ULT_MOTIVO_NFE = :m WHERE CODIGO = :nota`, {
		chave: nfce.chave, dh: nfce.dhCont, digest: tag(nfce.xml, 'DigestValue').slice(0, 100), amb: Number(ambiente) === 1 ? 1 : 2,
		m: 'NFC-e emitida em contingência na estação, aguardando transmissão.', nota,
	}, t);
	const xml = nfce.xml.replace(/[^\x00-\x7F]/g, (ch) => `&#${ch.codePointAt(0)};`);
	const x = await c.primeira(`SELECT CODIGO FROM ${c.PRI()}.xml_fatur WHERE FATUR = :nota ORDER BY CODIGO DESC LIMIT 1`, { nota }, t);
	if (x) await c.executar(`UPDATE ${c.PRI()}.xml_fatur SET XML_NFE = :xml WHERE CODIGO = :c`, { xml, c: Number(x.CODIGO) }, t);
	else await c.executar(`INSERT INTO ${c.PRI()}.xml_fatur (FATUR, XML_NFE) VALUES (:nota, :xml)`, { nota, xml }, t);
}

/**
 * Leva o último número da série da estação até o que ela usou sem conexão (venda online logo depois da contingência,
 * antes de a fila chegar): a numeração normal nunca repete um número já entregue ao consumidor.
 */
async function reservarNumeros(serie, ate) {
	if (!(serie > 0) || !(ate > 0)) return;
	await c.executar(`UPDATE ${c.PRI()}.series SET ULT_NF = GREATEST(IFNULL(ULT_NF, 0), :ate) WHERE CODIGO = :serie`, { ate, serie });
}

/**
 * NFC-e em contingência ainda não autorizadas (P com tpEmis 9) das empresas, as mais antigas primeiro: o agendamento
 * transmite de novo sem depender da estação.
 */
async function pendentes(limite = 50) {
	return c.consultar(`SELECT V.FATURAMENTO_ID FROM ${c.PRI()}.pdv_venda V JOIN ${c.PRI()}.cad_nf N ON N.CODIGO = V.FATURAMENTO_ID
		WHERE V.ORIGEM = 'OFFLINE' AND V.SITUACAO = 'GRAVADA' AND N.EMISSAO_NFE = 9 AND N.SITUACAO_NFE = 'P'
		ORDER BY V.ID LIMIT ${Math.max(1, Math.min(500, Number(limite) || 50))}`);
}

/** Transmite as pendentes (agendamento a cada poucos minutos). Devolve { tentadas, autorizadas }. */
async function transmitirPendentes({ http, env } = {}) {
	let tentadas = 0;
	let autorizadas = 0;
	for (const l of await pendentes()) {
		tentadas += 1;
		const r = await fiscal.emitir(Number(l.FATURAMENTO_ID), { http, env }).catch((e) => { console.error('MaestriaTech PDV: contingência', l.FATURAMENTO_ID, e.message); return null; });
		if (r && r.situacao === 'A') autorizadas += 1;
	}
	return { tentadas, autorizadas };
}

module.exports = {
	ICMS_OFFLINE, dadosFiscais, dadosDoXmlAutorizado, tributacaoDosProdutos, problemaDaTributacao, digitoDaChave, conferirNfce, gravarNaNota,
	reservarNumeros, pendentes, transmitirPendentes, tag,
};
