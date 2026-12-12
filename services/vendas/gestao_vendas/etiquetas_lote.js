const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const gabaritos = require('../../etiquetas/gabaritos');
const { gerarPdf } = require('../../etiquetas/pdf');
const t = require('./tabelas');
const lotes = require('./lotes');
const { hoje } = require('./cadastro_simples');

/*
 * Etiquetas dos clientes do lote (TFRM_EtiquetasClientesCatalogos do desktop, permissão 480.06): uma etiqueta de
 * endereço por cliente/contato do lote (× cópias), no endereço principal, de cobrança ou de entrega, em PDF na folha ou
 * no rolo escolhido (os gabaritos das Configurações de etiquetas do SAX Web). Depois de gerar, o lote pode ser marcado
 * como enviado, como o desktop: cada cliente/contato fica "enviou" com a data, o cliente recebe a data do último
 * envio de catálogo e o lote, a data e quem enviou.
 *
 * Diferenças do desktop: o PDF substitui a impressão direta na porta da impressora (modelos matriciais de tipos_etiq,
 * que o navegador não alcança); o lote só é marcado como enviado quando o usuário pede, depois de o PDF ser gerado (o
 * desktop marcava antes de imprimir, mesmo quando a impressão era cancelada); o cliente com vários sócios sai uma
 * vez por contato (o desktop repetia a etiqueta para cada sócio).
 */

const SUFIXO = { P: '', C: '_C', E: '_E' };
const juntar = (...p) => p.map((x) => String(x ?? '').trim()).filter(Boolean);

/** Layout fixo de endereço, proporcional ao tamanho da etiqueta. */
function layoutEndereco(midia) {
	const { largura: W, altura: H } = midia.etiqueta;
	const m = Math.min(3, W * 0.05);
	const linhas = [
		['nome', '{cliente.nome}', true], ['contato', 'A/C {contato.nome}', false], ['endereco', '{cliente.endereco}', false],
		['bairro', '{cliente.bairro}', false], ['cidade', '{cliente.cep}  {cliente.cidade_uf}', true],
	];
	const alt = (H - 2 * m) / linhas.length;
	const tamanho = Math.max(5, Math.min(11, alt * 2.2));
	return {
		elementos: linhas.map(([id, texto, negrito], i) => ({
			id, tipo: 'texto', x: m, y: m + i * alt, largura: W - 2 * m, altura: alt, texto, fonte: 'sans', tamanho, negrito, ajuste: 'reduzir', ocultar_vazio: id === 'contato',
		})),
	};
}

/** Dados das etiquetas do lote no endereço escolhido. */
async function dados(id, endereco, tr = null) {
	const s = SUFIXO[endereco] ?? '';
	const l = await b.consultar(`SELECT lc.LIG_ID_CLIENTE cliente, TRIM(c.NOME) nome, TRIM(cc.NOME) contato,
		c.ENDERECO${s} endereco, c.NUMERO${s} numero, c.COMPLEMENTO${s} complemento, c.BAIRRO${s} bairro, c.CEP${s} cep, c.CIDADE${s} cidade, c.ESTADO${s} uf
		FROM ${b.PRI()}.catalogos_lista_clientes lc JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = lc.LIG_ID_CLIENTE
		LEFT JOIN ${b.PUB()}.cli_cont cc ON cc.CODIGO = lc.ID_CONTATO WHERE lc.LIG_ID_LOTE = :id ORDER BY c.NOME, cc.SEQUENCIA`, { id }, tr);
	return l.map((x) => ({
		cliente: Number(x.cliente),
		'cliente.nome': String(x.nome || '').trim(), 'contato.nome': String(x.contato || '').trim(),
		'cliente.endereco': juntar(juntar(x.endereco, x.numero).join(', '), x.complemento).join(' - '),
		'cliente.bairro': String(x.bairro || '').trim(), 'cliente.cep': String(x.cep || '').trim(), 'cliente.cidade_uf': juntar(x.cidade, x.uf).join(' - '),
		semEndereco: !String(x.endereco || '').trim(),
	}));
}

/** Confere as opções das etiquetas: body { gabarito, endereco (P|C|E), copias (1..100), posicao_inicial, marcar_envio }. */
function opcoes(body = {}) {
	const midia = gabaritos.midia(String(body.gabarito || ''));
	if (!midia) throw new ErroBaixa(422, 'Escolha a folha ou o rolo das etiquetas.');
	const endereco = t.ENDERECOS[String(body.endereco || 'P').toUpperCase()] ? String(body.endereco || 'P').toUpperCase() : 'P';
	const copias = Number(body.copias || 1);
	if (!Number.isInteger(copias) || copias < 1 || copias > t.LIMITES.copias) throw new ErroBaixa(422, `Cópias de 1 a ${t.LIMITES.copias}.`);
	const porPagina = midia.colunas * midia.linhas;
	const posicao = Number(body.posicao_inicial || 1);
	if (!Number.isInteger(posicao) || posicao < 1 || posicao > porPagina) throw new ErroBaixa(422, `Posição inicial de 1 a ${porPagina}.`);
	return { midia, endereco, copias, posicao, marcar: body.marcar_envio === true || body.marcar_envio === 'S' };
}

/** Monta o PDF das etiquetas (regs × cópias) e os avisos de endereço vazio. */
async function montarPdf(regs, op, titulo) {
	const etiquetas = regs.flatMap((r) => Array.from({ length: op.copias }, () => r));
	if (etiquetas.length > t.LIMITES.etiquetas) throw new ErroBaixa(422, `São ${etiquetas.length} etiquetas; o limite por vez é ${t.LIMITES.etiquetas}. Diminua as cópias.`);
	const pdf = await gerarPdf({ midia: op.midia, layout: layoutEndereco(op.midia), etiquetas, posicaoInicial: op.posicao, titulo });
	const semEndereco = [...new Set(regs.filter((r) => r.semEndereco).map((r) => r.cliente))];
	const avisos = semEndereco.length ? [`${semEndereco.length} cliente(s) sem o endereço ${t.ENDERECOS[op.endereco].toLowerCase()} preenchido: ${semEndereco.slice(0, 10).join(', ')}.`] : [];
	return { pdf, etiquetas: etiquetas.length, avisos: [...avisos, ...pdf.avisos] };
}

/**
 * Etiqueta de um cliente (Catálogos enviados do cliente, como o desktop: aos cuidados do 1º contato), no endereço
 * escolhido. Devolve { pdf, etiquetas, avisos }.
 */
async function pdfCliente(cliente, op, tr = null) {
	const s = SUFIXO[op.endereco] ?? '';
	const [x] = await b.consultar(`SELECT c.CODIGO cliente, TRIM(c.NOME) nome, (SELECT TRIM(cc.NOME) FROM ${b.PUB()}.cli_cont cc WHERE cc.CLIENTE = c.CODIGO ORDER BY cc.SEQUENCIA LIMIT 1) contato,
		c.ENDERECO${s} endereco, c.NUMERO${s} numero, c.COMPLEMENTO${s} complemento, c.BAIRRO${s} bairro, c.CEP${s} cep, c.CIDADE${s} cidade, c.ESTADO${s} uf
		FROM ${b.PUB()}.cad_clie c WHERE c.CODIGO = :cliente`, { cliente }, tr);
	if (!x) throw new ErroBaixa(404, 'Cliente não encontrado.');
	const reg = {
		cliente: Number(x.cliente), 'cliente.nome': String(x.nome || '').trim(), 'contato.nome': String(x.contato || '').trim(),
		'cliente.endereco': juntar(juntar(x.endereco, x.numero).join(', '), x.complemento).join(' - '),
		'cliente.bairro': String(x.bairro || '').trim(), 'cliente.cep': String(x.cep || '').trim(), 'cliente.cidade_uf': juntar(x.cidade, x.uf).join(' - '),
		semEndereco: !String(x.endereco || '').trim(),
	};
	return montarPdf([reg], op, `Etiqueta do cliente ${reg.cliente}`);
}

/**
 * Gera o PDF. body: { gabarito, endereco (P|C|E), copias (1..100), posicao_inicial, marcar_envio }. Devolve
 * { pdf (Buffer), etiquetas, paginas, avisos, marcados }.
 */
async function gerar(id, body = {}, ctx) {
	const op = opcoes(body);
	const { endereco, marcar } = op;
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const lote = await lotes.ler(id, ctx, tr, { travar: marcar });
		const regs = await dados(lote.id, endereco, tr);
		if (!regs.length) throw new ErroBaixa(422, 'Não há clientes no lote para imprimir.');
		const { pdf, etiquetas, avisos } = await montarPdf(regs, op, `Etiquetas do lote ${lote.id}`);
		if (marcar) {
			const data = hoje();
			await b.executar(`UPDATE ${b.PRI()}.catalogos_lista_clientes SET ENVIOU = 'S', DATA_ENVIO = :data WHERE LIG_ID_LOTE = :id`, { data, id: lote.id }, tr);
			await b.executar(`UPDATE ${b.PUB()}.cad_clie SET DATA_ULT_ENVIO_CATALOGO = :data WHERE CODIGO IN (:clientes)`, { data, clientes: [...new Set(regs.map((r) => r.cliente))] }, tr);
			await b.executar(`UPDATE ${b.PRI()}.catalogos_lote SET DATA_ENVIO = :data, ID_USUARIO_ENVIO = :usuario WHERE ID_LOTE = :id`, { data, usuario: ctx.usuario, id: lote.id }, tr);
		}
		return { lote, pdf: pdf.buffer, etiquetas, paginas: pdf.paginas, avisos, marcados: marcar ? regs.length : 0 };
	});
}

/** Gabaritos oferecidos (folhas e rolos das etiquetas do SAX Web). */
const opcoesGabaritos = () => gabaritos.GABARITOS.map((g) => ({ chave: g.chave, nome: g.nome, grupo: g.grupo, por_pagina: g.colunas * g.linhas }));

module.exports = { gerar, dados, layoutEndereco, opcoesGabaritos, opcoes, pdfCliente };
