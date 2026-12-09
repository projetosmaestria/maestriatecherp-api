const html = require('./html_seguro');
const { formatar, TIPOS: FORMATOS } = require('./formatar');
const catalogo = require('./catalogo');

/*
 * Modelos de documentos: o motor único (prévia, impressão, e-mail, WhatsApp, assinatura usam o mesmo).
 *
 * Sintaxe do modelo (HTML do editor, já limpo por html_seguro.js):
 *   {{grupo.campo}}             variável do catálogo do tipo, formatada pelo tipo dela (formatar.js)
 *   {{grupo.campo|formato}}     com outro formato (data_extenso, extenso, moeda_rs...)
 *   <img src="{{empresa.logo}}"> variável de imagem no endereço da imagem
 *   data-repetir="itens"        o elemento (linha <tr> ou bloco) se repete para cada item; dentro dele valem
 *                               {{item.*}} (servicos → {{servico.*}}, parcelas → {{parcela.*}})
 *   data-repetir="checklist_itens" dentro de data-repetir="checklists" (lista com "pai" no catálogo): repete para
 *                               cada item da linha do pai; é a única repetição aceita dentro de outra
 *   data-se="cliente.email" data-se-op="preenchido|vazio|igual|diferente|maior|menor" data-se-valor="..."
 *                               o elemento só aparece se a condição valer
 *   <span data-revisar="»XX[000]">  marcador do desktop sem tradução (importação): não sai no documento
 *   {{pagina.numero}} / {{pagina.total}}  número da página e total (no cabeçalho/rodapé do PDF)
 *
 * Os valores entram sempre escapados (nada do cadastro vira HTML). Variável fora do catálogo não é trocada: a gravação
 * do modelo é recusada (validar()) e, na impressão, ela sai vazia.
 */

const VARIAVEL = /\{\{\s*([a-z_]+\.[a-z0-9_]+)\s*(?:\|\s*([a-z_]+)\s*)?\}\}/g;

const PAGINA_PADRAO = {
	orientacao: 'retrato', margem_superior: 15, margem_inferior: 15, margem_esquerda: 15, margem_direita: 15,
	altura_cabecalho: 0, altura_rodape: 10, fonte_tamanho: 10,
};
const LIMITES = {
	margem_superior: [5, 50], margem_inferior: [5, 50], margem_esquerda: [5, 50], margem_direita: [5, 50],
	altura_cabecalho: [0, 80], altura_rodape: [0, 60], fonte_tamanho: [7, 16],
};

/** Configuração da página, com os limites aplicados. */
function pagina(p) {
	let entrada = p;
	if (typeof p === 'string') { try { entrada = JSON.parse(p || '{}'); } catch (e) { entrada = {}; } }
	const r = { ...PAGINA_PADRAO };
	for (const [k, [min, max]] of Object.entries(LIMITES)) {
		const v = Number(entrada && entrada[k]);
		if (entrada && entrada[k] !== undefined && entrada[k] !== '' && Number.isFinite(v)) r[k] = Math.min(max, Math.max(min, Math.round(v)));
	}
	r.orientacao = entrada && entrada.orientacao === 'paisagem' ? 'paisagem' : 'retrato';
	return r;
}

/** Valor pelo caminho "grupo.campo" nos dados (ou na linha da repetição). */
function ler(dados, escopo, caminho) {
	const [grupo, campo] = caminho.split('.');
	const base = Object.prototype.hasOwnProperty.call(escopo, grupo) ? escopo[grupo] : dados[grupo];
	if (!base || typeof base !== 'object') return undefined;
	return Object.prototype.hasOwnProperty.call(base, campo) ? base[campo] : undefined;
}

function valorDaVariavel(variaveis, dados, escopo, chave, formato) {
	const v = variaveis[chave];
	if (!v) return '';
	const tipo = formato && FORMATOS.includes(formato) ? formato : v.tipo;
	return formatar(ler(dados, escopo, v.fonte), tipo);
}

/** Avalia a condição do elemento (valor cru do catálogo, sem formatação). */
function condicaoValida(variaveis, dados, escopo, chave, op, esperado) {
	const v = variaveis[chave];
	const bruto = v ? ler(dados, escopo, v.fonte) : undefined;
	const vazio = bruto === undefined || bruto === null || String(bruto).trim() === '' || (v && v.tipo.startsWith('data') && !formatar(bruto, 'data'));
	if (op === 'vazio') return vazio;
	if (op === 'preenchido' || !op) {
		if (vazio) return false;
		// Valores numéricos zerados contam como "sem valor" (desconto 0, frete 0)
		return !(typeof bruto === 'number' && bruto === 0);
	}
	const alvo = String(esperado ?? '').trim();
	const num = (x) => {
		const s = String(x).trim();
		if (/^-?\d{1,3}(\.\d{3})*,\d+$/.test(s) || /^-?\d+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
		return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
	};
	// Datas: o valor pode ser escrito como dd/mm/aaaa
	const dataTela = alvo.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	const alvoCmp = dataTela ? `${dataTela[3]}-${dataTela[2]}-${dataTela[1]}` : alvo;
	const a = vazio ? '' : (v && v.tipo.startsWith('data') ? formatar(bruto, 'data').split('/').reverse().join('-') : bruto);
	const na = num(a);
	const nb = num(alvoCmp);
	const numerico = Number.isFinite(na) && Number.isFinite(nb);
	if (op === 'igual') return numerico ? na === nb : String(a).trim().toLowerCase() === alvoCmp.toLowerCase();
	if (op === 'diferente') return numerico ? na !== nb : String(a).trim().toLowerCase() !== alvoCmp.toLowerCase();
	if (op === 'maior') return numerico ? na > nb : String(a) > alvoCmp && !vazio;
	if (op === 'menor') return numerico ? na < nb : String(a) < alvoCmp && !vazio;
	return true;
}

// ------------------------------------------------------------------------------------------- validação

/**
 * Confere as variáveis, as repetições e as condições do modelo para o tipo. Devolve a lista de problemas (vazia se
 * estiver tudo certo).
 */
function validar(conteudoHtml, tipo, { area = 'corpo' } = {}) {
	const variaveis = catalogo.variaveis(tipo);
	const listas = Object.fromEntries(catalogo.listas(tipo).map((l) => [l.chave, l]));
	const problemas = new Set();
	const nomeArea = { corpo: 'No texto', cabecalho: 'No cabeçalho', rodape: 'No rodapé' }[area] || 'No modelo';
	const conferir = (chave, ancestrais, onde) => {
		const v = variaveis[chave];
		if (!v) { problemas.add(`${nomeArea}: a variável {{${chave}}} não existe para este tipo de documento.`); return; }
		if (v.lista) {
			const dentro = ancestrais.some((a) => a.attrs && a.attrs['data-repetir'] === v.lista);
			if (!dentro) problemas.add(`${nomeArea}: {{${chave}}} (${v.grupo}) só vale dentro de uma linha marcada com "Repetir para cada ${(listas[v.lista] || catalogo.LISTAS[v.lista]).rotulo.toLowerCase()}"${onde}.`);
		}
	};
	html.percorrer(html.analisar(conteudoHtml), (no, ancestrais) => {
		if (no.tipo === 'texto') {
			for (const m of no.texto.matchAll(VARIAVEL)) {
				conferir(m[1], ancestrais, '');
				if (m[2] && !FORMATOS.includes(m[2])) problemas.add(`${nomeArea}: o formato "${m[2]}" de {{${m[1]}}} não existe.`);
			}
			// Restos de chaves que não formam variável: {{ algo }}
			const sobras = no.texto.replace(VARIAVEL, '').match(/\{\{[^}]{0,60}\}\}/g);
			if (sobras) problemas.add(`${nomeArea}: ${sobras.slice(0, 3).join(', ')} não é uma variável válida (use o painel de variáveis).`);
			return;
		}
		if (no.tipo !== 'elemento') return;
		if (no.tag === 'img' && /^\{\{/.test(no.attrs.src || '')) {
			const chave = no.attrs.src.replace(/[{}\s]/g, '');
			if (!variaveis[chave] || variaveis[chave].tipo !== 'imagem') problemas.add(`${nomeArea}: a imagem usa {{${chave}}}, que não é uma variável de imagem.`);
		}
		const lista = no.attrs['data-repetir'];
		if (lista && !listas[lista]) problemas.add(`${nomeArea}: a repetição "${lista}" não existe neste tipo de documento (use ${Object.values(listas).map((l) => l.plural.toLowerCase()).join(', ')}).`);
		const acima = ancestrais.filter((a) => a.attrs && a.attrs['data-repetir']).map((a) => a.attrs['data-repetir']);
		const pai = lista && listas[lista] ? listas[lista].pai : null;
		if (lista && pai) {
			if (acima.length !== 1 || acima[0] !== pai) problemas.add(`${nomeArea}: "Repetir para cada ${listas[lista].rotulo.toLowerCase()}" só vale dentro do grupo de linhas que repete cada ${(listas[pai] || catalogo.LISTAS[pai]).rotulo.toLowerCase()}.`);
		} else if (lista && acima.length) problemas.add(`${nomeArea}: não é possível repetir uma linha dentro de outra repetição.`);
		if (no.attrs['data-se']) {
			conferir(no.attrs['data-se'], [...ancestrais, no], ' (condição)');
			const op = no.attrs['data-se-op'] || 'preenchido';
			if (['igual', 'diferente', 'maior', 'menor'].includes(op) && !String(no.attrs['data-se-valor'] || '').trim()) {
				problemas.add(`${nomeArea}: a condição com {{${no.attrs['data-se']}}} precisa de um valor para comparar.`);
			}
		}
	});
	return [...problemas];
}

/** Marcadores do desktop ainda sem tradução (spans data-revisar). */
function pendentes(conteudoHtml) {
	const lista = [];
	html.percorrer(html.analisar(conteudoHtml), (no) => { if (no.tipo === 'elemento' && no.attrs['data-revisar']) lista.push(no.attrs['data-revisar']); });
	return lista;
}

// ------------------------------------------------------------------------------------------- renderização

const PAGINA_HTML = { 'pagina.numero': '<span class="doc-pag-num"></span>', 'pagina.total': '<span class="doc-pag-total"></span>' };

function trocarTexto(texto, ctx, escopo) {
	const partes = [];
	let ultimo = 0;
	for (const m of texto.matchAll(VARIAVEL)) {
		partes.push(html.escaparTexto(texto.slice(ultimo, m.index)));
		if (PAGINA_HTML[m[1]]) partes.push(PAGINA_HTML[m[1]]);
		else partes.push(html.escaparTexto(valorDaVariavel(ctx.variaveis, ctx.dados, escopo, m[1], m[2])).replace(/\r?\n/g, '<br>'));
		ultimo = m.index + m[0].length;
	}
	partes.push(html.escaparTexto(texto.slice(ultimo)));
	return partes.join('');
}

const SEM_SAIDA = ['data-repetir', 'data-se', 'data-se-op', 'data-se-valor', 'data-var', 'data-revisar'];

function renderizarNo(no, ctx, escopo) {
	if (no.tipo === 'texto') return trocarTexto(no.texto, ctx, escopo);
	if (no.tipo === 'raiz') return no.filhos.map((f) => renderizarNo(f, ctx, escopo)).join('');
	if (no.tipo !== 'elemento') return '';
	const a = no.attrs || {};
	if (a['data-revisar'] !== undefined) return '';
	if (a['data-se'] && !condicaoValida(ctx.variaveis, ctx.dados, escopo, a['data-se'], a['data-se-op'] || 'preenchido', a['data-se-valor'])) return '';
	const umaVez = (esc) => {
		const attrs = { ...a };
		for (const k of SEM_SAIDA) delete attrs[k];
		if (no.tag === 'img' && /^\{\{/.test(attrs.src || '')) {
			const chave = attrs.src.replace(/[{}\s]/g, '');
			const v = ctx.variaveis[chave];
			const src = v && v.tipo === 'imagem' ? String(ler(ctx.dados, esc, v.fonte) || '') : '';
			if (!/^data:image\/(png|jpe?g|gif|bmp);base64,/i.test(src)) return '';
			attrs.src = src;
		}
		const copia = { tipo: 'elemento', tag: no.tag, attrs, filhos: [] };
		const abertura = html.serializar(copia).replace(new RegExp(`</${no.tag}>$`), '');
		if (html.VAZIAS.has(no.tag)) return abertura;
		return `${abertura}${no.filhos.map((f) => renderizarNo(f, ctx, esc)).join('')}</${no.tag}>`;
	};
	const lista = a['data-repetir'];
	if (lista && catalogo.LISTAS[lista]) {
		const linhas = catalogo.linhasDaLista(lista, ctx.dados, escopo);
		const nome = catalogo.LISTAS[lista].escopo;
		return linhas.map((linha) => umaVez({ ...escopo, [nome]: linha })).join('');
	}
	return umaVez(escopo);
}

/** HTML do trecho com os dados (sem a página). */
function renderizar(conteudoHtml, tipo, dados) {
	const ctx = { variaveis: catalogo.variaveis(tipo), dados: dados || {} };
	return renderizarNo(html.analisar(conteudoHtml), ctx, {});
}

/** CSS base do documento: o mesmo no editor (public/dist/css/modelos_documentos.css) e no PDF. */
function css(p) {
	return `
body { font-family: "DejaVu Sans", sans-serif; font-size: ${p.fonte_tamanho}pt; color: #111; line-height: 1.3; }
p { margin: 0 0 4pt 0; }
h1 { font-size: 16pt; margin: 0 0 6pt 0; } h2 { font-size: 13pt; margin: 0 0 5pt 0; } h3 { font-size: 11pt; margin: 0 0 4pt 0; }
table { border-collapse: collapse; }
td, th { padding: 2pt 4pt; vertical-align: top; border: 0.5pt solid #9aa5b1; }
th { background: #eef1f4; font-weight: bold; text-align: left; }
table.doc-sem-borda > tbody > tr > td, table.doc-sem-borda > tbody > tr > th, table.doc-sem-borda > tr > td,
table.doc-sem-borda > thead > tr > th { border: 0; }
table.doc-sem-borda th { background: none; }
img { max-width: 100%; }
hr { border: 0; border-top: 0.5pt solid #9aa5b1; margin: 4pt 0; }
hr.doc-quebra { page-break-after: always; border: 0; margin: 0; height: 0; }
ul, ol { margin: 0 0 4pt 0; padding-left: 18pt; }
.doc-pag-num:after { content: counter(page); }
.doc-pag-total:after { content: counter(pages); }`;
}

/**
 * Documento completo para o Dompdf: página A4, margens, cabeçalho e rodapé repetidos em todas as páginas
 * (position: fixed dentro da margem) e o corpo.
 */
function documento({ titulo = 'Documento', corpo = '', cabecalho = '', rodape = '', pagina: pg }) {
	const p = pagina(pg);
	const topo = p.margem_superior + (cabecalho ? p.altura_cabecalho : 0);
	const base = p.margem_inferior + (rodape ? p.altura_rodape : 0);
	return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${html.escapar(titulo)}</title>
<style>
@page { size: A4 ${p.orientacao === 'paisagem' ? 'landscape' : 'portrait'}; margin: ${topo}mm ${p.margem_direita}mm ${base}mm ${p.margem_esquerda}mm; }
${css(p)}
#doc-cabecalho { position: fixed; top: -${p.altura_cabecalho}mm; left: 0; right: 0; height: ${p.altura_cabecalho}mm; overflow: hidden; }
#doc-rodape { position: fixed; bottom: -${p.altura_rodape}mm; left: 0; right: 0; height: ${p.altura_rodape}mm; overflow: hidden; }
</style></head><body>
${cabecalho ? `<div id="doc-cabecalho">${cabecalho}</div>` : ''}
${rodape ? `<div id="doc-rodape">${rodape}</div>` : ''}
<div id="doc-corpo">${corpo}</div>
</body></html>`;
}

/** Modelo + dados → { html (documento completo), orientacao }. */
function montar(modelo, tipo, dados, titulo) {
	const p = pagina(modelo.pagina);
	return {
		html: documento({
			titulo,
			corpo: renderizar(modelo.conteudo || '', tipo, dados),
			cabecalho: p.altura_cabecalho > 0 && String(modelo.cabecalho || '').trim() ? renderizar(modelo.cabecalho, tipo, dados) : '',
			rodape: p.altura_rodape > 0 && String(modelo.rodape || '').trim() ? renderizar(modelo.rodape, tipo, dados) : '',
			pagina: p,
		}),
		orientacao: p.orientacao,
		pagina: p,
	};
}

module.exports = { validar, pendentes, renderizar, documento, montar, pagina, css, condicaoValida, PAGINA_PADRAO, LIMITES, VARIAVEL };
