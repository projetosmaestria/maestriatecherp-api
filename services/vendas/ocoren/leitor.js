const codigos = require('./codigos');

/*
 * Leitor do arquivo OCOREN (EDI PROCEDA de ocorrências de entrega) — módulo puro, sem banco.
 *
 *   const r = leitor.ler(bufferOuTexto)
 *   r.layout        '3.1' | '5.0' | ''    (detectado pelo 2º registro: 340 = 3.1/3.0, 540 = 5.0)
 *   r.cabecalho     { remetente, destinatario, data_arquivo, intercambio, identificacao }
 *   r.transportadoras [{ cnpj, nome, linha }]  (um bloco 341/541 por transportadora; o desktop lia só o primeiro)
 *   r.ocorrencias   [{ linha, cnpj_emissor, serie, numero_nf, codigo, descricao, codigo_observacao, texto_livre,
 *                      data_hora, transportadora_cnpj, transportadora_nome, ct_filial, ct_serie, ct_numero,
 *                      redespacho_cnpj, redespacho_texto, tipo_entrega }]
 *   r.erros         [{ linha, mensagem }]  — linha inválida não derruba o arquivo (defeito D7 do desktop)
 *   r.ignorados     { '544': 3, ... }       — registros lidos e não usados
 *   r.linhas        total de linhas com conteúdo
 *
 * Layout 3.1 (120 posições; posições contadas a partir de 1, como no manual):
 *   000 remetente 4/35, destinatário 39/35, data DDMMAA 74/6, hora HHMM 80/4, intercâmbio 84/12
 *   340 identificação do documento 4/14
 *   341 CNPJ da transportadora 4/14, razão social 18/40
 *   342 CNPJ do emissor 4/14, série 18/3, número 21/8, código 29/2, data DDMMAAAA 31/8, hora HHMM 39/4,
 *       código de observação 43/2, texto livre 45/70
 *   343 redespacho: CNPJ contratante 4/14, filial 18/10, série do CT 28/5, número do CT 33/12, recebedor 45/76
 * Layout 5.0 (250 posições, manual PROCEDA 5.0 publicado pela Intelipost):
 *   000 igual ao 3.1;  540 identificação 4/14;  541 CNPJ 4/14, razão social 18/50
 *   542 CNPJ do emissor 4/14, série 18/3, número 21/9, código 30/3, data 33/8, hora 41/4, observação 45/2,
 *       conhecimento: filial 127/10, série 137/5, número 142/12; tipo de entrega 154/1
 *   543 texto livre 4/70, 74/70, 144/70 (complemento da 542 anterior)
 *   544 itens da nota (ignorado)
 *   545 redespacho: contratante 4/14, emissor do CT 18/14, filial 32/10, série 42/5, número 47/12
 *   549 finalizador: quantidade de 542 em 4/4 (conferida)
 */

const campo = (linha, pos, tam) => linha.substr(pos - 1, tam);
const texto = (linha, pos, tam) => campo(linha, pos, tam).trim();
const digitos = (v) => String(v || '').replace(/\D/g, '');

/** Texto do arquivo: UTF-8 quando válido, senão latin1 (ANSI, o mais comum nas transportadoras). */
function decodificar(entrada) {
	if (typeof entrada === 'string') return entrada.replace(/^﻿/, '');
	const buf = Buffer.isBuffer(entrada) ? entrada : Buffer.from(entrada || '');
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
	} catch (e) {
		return buf.toString('latin1');
	}
}

/** DDMMAAAA (ou DDMMAA) + HHMM -> 'AAAA-MM-DD HH:MM:00'; null se inválida. Hora vazia = 00:00. */
function dataHora(data, hora) {
	const d = String(data || '').trim();
	let dia; let mes; let ano;
	if (/^\d{8}$/.test(d)) { dia = +d.slice(0, 2); mes = +d.slice(2, 4); ano = +d.slice(4, 8); }
	else if (/^\d{6}$/.test(d)) { dia = +d.slice(0, 2); mes = +d.slice(2, 4); ano = 2000 + +d.slice(4, 6); }
	else return null;
	const h = String(hora || '').trim() || '0000';
	if (!/^\d{4}$/.test(h)) return null;
	const hh = +h.slice(0, 2); const mm = +h.slice(2, 4);
	if (hh > 23 || mm > 59 || ano < 2000 || ano > 2099) return null;
	const dt = new Date(Date.UTC(ano, mes - 1, dia));
	if (dt.getUTCFullYear() !== ano || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) return null;
	const p = (n) => String(n).padStart(2, '0');
	return `${ano}-${p(mes)}-${p(dia)} ${p(hh)}:${p(mm)}:00`;
}

const REG = {
	'3.1': { documento: '340', transportadora: '341', ocorrencia: '342', redespacho: '343' },
	'5.0': { documento: '540', transportadora: '541', ocorrencia: '542', complemento: '543', itens: '544', redespacho: '545', fim: '549' },
};

function detectar(linhas) {
	const tipos = linhas.map((l) => l.texto.slice(0, 3));
	if (tipos[0] !== '000') return '';
	if (tipos[1] === '340') return '3.1';
	if (tipos[1] === '540') return '5.0';
	return '';
}

function ler(entrada) {
	const conteudo = decodificar(entrada);
	const linhas = conteudo.split(/\r\n|\n|\r/)
		.map((t, i) => ({ numero: i + 1, texto: t.replace(/\s+$/, '') }))
		.filter((l) => l.texto.length > 0);
	const r = { layout: '', cabecalho: {}, transportadoras: [], ocorrencias: [], erros: [], ignorados: {}, linhas: linhas.length };
	if (!linhas.length) {
		r.erros.push({ linha: 0, mensagem: 'O arquivo está vazio.' });
		return r;
	}
	r.layout = detectar(linhas);
	if (!r.layout) {
		r.erros.push({ linha: 1, mensagem: 'Não é um arquivo OCOREN 3.1 ou 5.0: a 1ª linha deve começar com 000 e a 2ª com 340 (3.1) ou 540 (5.0).' });
		return r;
	}
	const reg = REG[r.layout];
	const cinco = r.layout === '5.0';
	const tam = cinco ? 250 : 120;
	let transp = { cnpj: '', nome: '' };
	let ultima = null;
	let qtd549 = null;

	for (const { numero, texto: bruto } of linhas) {
		const l = bruto.padEnd(tam, ' ');
		const tipo = l.slice(0, 3);
		const erro = (mensagem) => r.erros.push({ linha: numero, mensagem });
		if (tipo === '000') {
			r.cabecalho = {
				remetente: texto(l, 4, 35), destinatario: texto(l, 39, 35),
				data_arquivo: dataHora(campo(l, 74, 6), campo(l, 80, 4)), intercambio: texto(l, 84, 12),
			};
		} else if (tipo === reg.documento) {
			if (!r.cabecalho.identificacao) r.cabecalho.identificacao = texto(l, 4, 14);
		} else if (tipo === reg.transportadora) {
			const cnpj = digitos(campo(l, 4, 14));
			if (cnpj.length !== 14) erro('CNPJ da transportadora inválido (registro ' + tipo + ', posição 4).');
			transp = { cnpj, nome: texto(l, 18, cinco ? 50 : 40), linha: numero };
			r.transportadoras.push(transp);
		} else if (tipo === reg.ocorrencia) {
			ultima = null;
			const problemas = [];
			const cnpj = campo(l, 4, 14).trim();
			if (!/^\d{14}$/.test(cnpj)) problemas.push('CNPJ do emissor da nota inválido');
			const numeroNf = campo(l, 21, cinco ? 9 : 8).trim();
			if (!/^\d+$/.test(numeroNf) || Number(numeroNf) <= 0) problemas.push('número da nota inválido');
			const cod = codigos.normalizar(campo(l, cinco ? 30 : 29, cinco ? 3 : 2));
			if (!cod) problemas.push('código da ocorrência inválido');
			const dh = dataHora(campo(l, cinco ? 33 : 31, 8), campo(l, cinco ? 41 : 39, 4));
			if (!dh) problemas.push('data/hora da ocorrência inválida');
			if (problemas.length) {
				erro(`Ocorrência ignorada: ${problemas.join(', ')}.`);
				continue;
			}
			const obs = campo(l, cinco ? 45 : 43, 2).trim();
			ultima = {
				linha: numero,
				cnpj_emissor: cnpj,
				serie: campo(l, 18, 3).trim(),
				numero_nf: Number(numeroNf),
				codigo: cod,
				descricao: codigos.descricao(cod),
				codigo_observacao: /^0[1-5]$/.test(obs) ? obs : '',
				texto_livre: cinco ? '' : texto(l, 45, 70),
				data_hora: dh,
				transportadora_cnpj: transp.cnpj,
				transportadora_nome: transp.nome,
				ct_filial: cinco ? texto(l, 127, 10) : '',
				ct_serie: cinco ? texto(l, 137, 5) : '',
				ct_numero: cinco ? texto(l, 142, 12) : '',
				redespacho_cnpj: '',
				redespacho_texto: '',
				tipo_entrega: cinco ? texto(l, 154, 1) : '',
			};
			r.ocorrencias.push(ultima);
		} else if (tipo === reg.redespacho) {
			if (!ultima) { erro(`Registro ${tipo} (redespacho) sem a ocorrência antes dele.`); continue; }
			ultima.redespacho_cnpj = digitos(campo(l, 4, 14));
			if (cinco) {
				ultima.ct_filial = ultima.ct_filial || texto(l, 32, 10);
				ultima.ct_serie = ultima.ct_serie || texto(l, 42, 5);
				ultima.ct_numero = ultima.ct_numero || texto(l, 47, 12);
			} else {
				ultima.ct_filial = texto(l, 18, 10);
				ultima.ct_serie = texto(l, 28, 5);
				ultima.ct_numero = texto(l, 33, 12);
				ultima.redespacho_texto = texto(l, 45, 76).slice(0, 80);
			}
		} else if (cinco && tipo === reg.complemento) {
			if (!ultima) { erro('Registro 543 (texto da ocorrência) sem a ocorrência antes dele.'); continue; }
			ultima.texto_livre = [texto(l, 4, 70), texto(l, 74, 70), texto(l, 144, 70)].filter(Boolean).join(' ').slice(0, 255);
		} else if (cinco && tipo === reg.fim) {
			qtd549 = (qtd549 || 0) + (Number(campo(l, 4, 4)) || 0);
		} else {
			r.ignorados[tipo] = (r.ignorados[tipo] || 0) + 1;
		}
	}
	if (qtd549 !== null) {
		const lidas = r.ocorrencias.length + r.erros.filter((e) => /^Ocorrência ignorada/.test(e.mensagem)).length;
		if (qtd549 !== lidas) r.erros.push({ linha: 0, mensagem: `O finalizador (549) informa ${qtd549} ${qtd549 === 1 ? 'ocorrência' : 'ocorrências'}, mas o arquivo tem ${lidas}.` });
	}
	if (!r.transportadoras.length) r.erros.push({ linha: 0, mensagem: `O arquivo não tem o registro da transportadora (${reg.transportadora}).` });
	return r;
}

module.exports = { ler, decodificar, dataHora };
