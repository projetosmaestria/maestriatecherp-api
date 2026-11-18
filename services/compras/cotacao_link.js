const crypto = require('crypto');
const calculo = require('./cotacao_compra');

/*
 * Link do fornecedor na cotação de compra (Compras > Cotações) e validação da resposta — regras sem acesso ao banco,
 * usadas por controllers/compra/cotacao_compra_acoes.js (resposta digitada pelo comprador),
 * controllers/compra/cotacao_compra_link.js (gerar, enviar e revogar o link) e controllers/compra/cotacao_publica.js
 * (página do fornecedor, sem login). Testadas em test/compra/cotacao_link.test.js.
 *
 *   gerarToken()                 32 bytes aleatórios em base64url (43 caracteres): a credencial do link
 *   hashToken(token)             SHA-256 em hexadecimal: só ele vai para o banco (TOKEN_HASH)
 *   tokenComFormato(token)       confere o formato antes de qualquer consulta
 *   mesmoHash(a, b)              comparação em tempo constante
 *   chaveItem(hash, codigo, tipo) identificador opaco do item (produto 'P' ou serviço 'S') na página pública (não expõe o código)
 *   preencherMensagem(modelo, v) marcadores {fornecedor} {empresa} {cotacao} {prazo} {link}
 *   celularWhatsapp(celular)     número para o wa.me (55 + DDD + número) ou '' se não for um celular válido
 *   lerResposta(corpo, itens, o) valida e normaliza a resposta (comprador e fornecedor), com os limites de cada campo
 *   pendenciasEnvio(resposta, i) o que falta para enviar a proposta pela página pública
 */

const TOKEN_FORMATO = /^[A-Za-z0-9_-]{43}$/;
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;

const LIMITES = {
	preco: 99999999, casasPreco: 6, desconto: 99999999, ipi: 100, prazo: 999, frete: 99999999.99,
	contato: 80, telefone: 20, email: 120, condicao: 100, observacaoGeral: 1000, motivo: 500,
	marca: 60, codigo: 60, observacaoItem: 500, modelo: 100, descricaoOferta: 500,
};

function gerarToken() {
	return crypto.randomBytes(32).toString('base64url');
}

const tokenComFormato = (token) => TOKEN_FORMATO.test(String(token || ''));

function hashToken(token) {
	return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function mesmoHash(a, b) {
	const x = Buffer.from(String(a || ''), 'utf8');
	const y = Buffer.from(String(b || ''), 'utf8');
	return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/**
 * Chave opaca e estável do item para a página do fornecedor: depende do link (hash) e do produto ou serviço. A do
 * produto continua a mesma de antes (links já enviados); a do serviço leva o "S" antes do código e a do item sem
 * cadastro (tipo 'N', pelo ID do item) o "N".
 */
function chaveItem(tokenHash, codigo, tipo = 'P') {
	const marca = { S: 'S', N: 'N' }[tipo] || '';
	const base = `${tokenHash}|${marca}${Number(codigo)}`;
	return `${{ S: 's', N: 'n' }[tipo] || 'i'}${crypto.createHash('sha256').update(base).digest('hex').slice(0, 16)}`;
}

function preencherMensagem(modelo, valores = {}) {
	return String(modelo || '').replace(/\{(fornecedor|empresa|cotacao|prazo|link)\}/g, (m, chave) => (valores[chave] === undefined ? m : String(valores[chave])));
}

/** Celular brasileiro para o wa.me: 10 ou 11 dígitos com DDD (ou já com 55 na frente). Fixo (8 dígitos sem o 9) também passa. */
function celularWhatsapp(celular) {
	let d = String(celular || '').replace(/\D/g, '');
	if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
	if (d.length !== 10 && d.length !== 11) return '';
	if (/^(\d)\1+$/.test(d) || Number(d.slice(0, 2)) < 11) return '';
	return `55${d}`;
}

/**
 * Valida e normaliza a resposta de um fornecedor.
 *   corpo: { contato_nome, contato_telefone, contato_email, prazos_dias, condicao_pagamento, tipo_frete (C|F|''),
 *            valor_frete, validade_proposta (AAAA-MM-DD), prazo_entrega_dias, observacao, recusou, motivo_recusa,
 *            itens: [{ produto, disponivel (S|N), preco, desconto (R$ por unidade), perc_ipi, prazo_entrega_dias,
 *                      marca, codigo_fornecedor, observacao }] }
 *   itensCotacao: [{ produto, descricao }] — só esses produtos são aceitos
 *   opcoes.hoje (AAAA-MM-DD): com ela, a validade da proposta não pode ser passada (página pública)
 *   opcoes.servicos: [{ servico, descricao, rotulo }] — serviços da cotação; a resposta deles vem em corpo.servicos:
 *            [{ servico, disponivel, preco, desconto (R$ por unidade), prazo_entrega_dias (prazo de execução), observacao }],
 *            com preço e desconto em 2 casas (ser_comp é decimal(10,2)); sem IPI, marca e código no fornecedor
 *   opcoes.semCadastro: [{ id, tipo ('P'|'S'), descricao, rotulo }] — itens sem cadastro abertos da cotação; a resposta
 *            deles vem em corpo.itens_sem_cadastro: [{ id, disponivel, preco, desconto, perc_ipi, prazo_entrega_dias, marca,
 *            modelo, descricao_oferta, codigo_fornecedor, observacao }] (serviço: 2 casas, sem IPI)
 * Devolve { erros, recusou, geral, itens, servicos, semCadastro }. Campos ausentes (undefined) de contato_telefone/contato_email
 * ficam null (quem grava mantém o que já havia).
 */
function lerResposta(corpo, itensCotacao, { hoje = null, servicos: servicosCotacao = [], semCadastro: semCadastroCotacao = [] } = {}) {
	const b = corpo || {};
	const erros = [];
	const texto = (v, max, rotulo) => {
		const t = String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
		if (t.length > max) erros.push(`${rotulo}: até ${max} caracteres.`);
		return t.slice(0, max);
	};
	const valor = (v, max, casas, rotulo) => {
		if (v === '' || v === null || v === undefined) return 0;
		const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
		if (!Number.isFinite(n) || n < 0 || n > max) { erros.push(`${rotulo}: informe um valor entre 0 e ${max.toLocaleString('pt-BR')}.`); return 0; }
		return Math.round(n * 10 ** casas) / 10 ** casas;
	};
	const inteiro = (v, max, rotulo) => {
		if (v === '' || v === null || v === undefined) return 0;
		const n = Number(v);
		if (!Number.isInteger(n) || n < 0 || n > max) { erros.push(`${rotulo}: informe de 0 a ${max} dias.`); return 0; }
		return n;
	};
	const recusou = b.recusou === true || b.recusou === 'S';
	const prazos = calculo.lerPrazos(b.prazos_dias);
	if (prazos.erro) erros.push(prazos.erro);
	const tipoFrete = ['C', 'F'].includes(String(b.tipo_frete || '').toUpperCase()) ? String(b.tipo_frete).toUpperCase() : '';
	if (b.tipo_frete && !tipoFrete) erros.push('Frete: escolha CIF ou FOB.');
	let validade = '';
	if (b.validade_proposta) {
		const v = String(b.validade_proposta);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || v < '2000-01-01' || v > '2100-12-31') erros.push('Validade da proposta: data inválida.');
		else if (hoje && v < hoje) erros.push('Validade da proposta: informe hoje ou uma data futura.');
		else validade = v;
	}
	const telefone = b.contato_telefone === undefined ? null : texto(b.contato_telefone, LIMITES.telefone, 'Telefone do contato');
	if (telefone && !/^[\d\s()+.-]{8,20}$/.test(telefone)) erros.push('Telefone do contato: use só números (com DDD).');
	const email = b.contato_email === undefined ? null : texto(b.contato_email, LIMITES.email, 'E-mail do contato');
	if (email && !EMAIL_VALIDO.test(email)) erros.push('E-mail do contato: informe um e-mail válido.');
	const geral = {
		contato_nome: texto(b.contato_nome, LIMITES.contato, 'Contato'),
		contato_telefone: telefone,
		contato_email: email,
		prazos_dias: prazos.erro ? '' : calculo.textoPrazos(prazos.prazos),
		condicao_pagamento: texto(b.condicao_pagamento, LIMITES.condicao, 'Condição de pagamento'),
		tipo_frete: tipoFrete,
		valor_frete: valor(b.valor_frete, LIMITES.frete, 2, 'Valor do frete'),
		validade_proposta: validade,
		prazo_entrega_dias: inteiro(b.prazo_entrega_dias, LIMITES.prazo, 'Prazo de entrega'),
		observacao: texto(b.observacao, LIMITES.observacaoGeral, 'Observação'),
		motivo_recusa: recusou ? texto(b.motivo_recusa, LIMITES.motivo, 'Motivo da recusa') : '',
	};

	const produtos = new Map((itensCotacao || []).map((i) => [Number(i.produto), i]));
	const brutos = Array.isArray(b.itens) ? b.itens : [];
	if (brutos.length > produtos.size) erros.push('A resposta tem mais itens do que a cotação.');
	const vistos = new Set();
	const itens = [];
	for (const i of brutos.slice(0, Math.max(produtos.size, 1))) {
		const produto = parseInt(i && i.produto, 10) || 0;
		const item = produtos.get(produto);
		if (!item) { erros.push(`O produto ${produto} não está na cotação.`); continue; }
		if (vistos.has(produto)) { erros.push(`O item ${item.descricao} está repetido na resposta.`); continue; }
		vistos.add(produto);
		const rot = item.rotulo || `${produto} - ${item.descricao}`;
		const disponivel = i.disponivel === 'N' || i.disponivel === false ? 'N' : 'S';
		const zerar = disponivel === 'N' || recusou;
		const preco = zerar ? 0 : valor(i.preco, LIMITES.preco, LIMITES.casasPreco, `Preço de ${rot}`);
		const desconto = zerar ? 0 : valor(i.desconto, LIMITES.desconto, 2, `Desconto de ${rot}`);
		if (desconto > 0 && desconto >= preco) erros.push(`Desconto de ${rot}: precisa ser menor que o preço unitário.`);
		itens.push({
			produto, disponivel, preco, desconto,
			perc_ipi: valor(i.perc_ipi, LIMITES.ipi, 2, `IPI de ${rot}`),
			prazo_entrega_dias: inteiro(i.prazo_entrega_dias, LIMITES.prazo, `Prazo de entrega de ${rot}`),
			marca: texto(i.marca, LIMITES.marca, `Marca de ${rot}`),
			codigo_fornecedor: texto(i.codigo_fornecedor, LIMITES.codigo, `Código no fornecedor de ${rot}`),
			observacao: texto(i.observacao, LIMITES.observacaoItem, `Observação de ${rot}`),
		});
	}
	const cadastro = new Map((servicosCotacao || []).map((x) => [Number(x.servico), x]));
	const brutosS = Array.isArray(b.servicos) ? b.servicos : [];
	if (brutosS.length > cadastro.size) erros.push('A resposta tem mais serviços do que a cotação.');
	const vistosS = new Set();
	const servicos = [];
	for (const i of brutosS.slice(0, Math.max(cadastro.size, 1))) {
		const servico = parseInt(i && i.servico, 10) || 0;
		const item = cadastro.get(servico);
		if (!item) { erros.push(`O serviço ${servico} não está na cotação.`); continue; }
		if (vistosS.has(servico)) { erros.push(`O serviço ${item.descricao} está repetido na resposta.`); continue; }
		vistosS.add(servico);
		const rot = item.rotulo || `serviço ${servico} - ${item.descricao}`;
		const disponivel = i.disponivel === 'N' || i.disponivel === false ? 'N' : 'S';
		const zerar = disponivel === 'N' || recusou;
		const preco = zerar ? 0 : valor(i.preco, LIMITES.preco, 2, `Preço de ${rot}`);
		const desconto = zerar ? 0 : valor(i.desconto, LIMITES.desconto, 2, `Desconto de ${rot}`);
		if (desconto > 0 && desconto >= preco) erros.push(`Desconto de ${rot}: precisa ser menor que o preço unitário.`);
		servicos.push({
			servico, disponivel, preco, desconto, perc_ipi: 0,
			prazo_entrega_dias: inteiro(i.prazo_entrega_dias, LIMITES.prazo, `Prazo de execução de ${rot}`),
			marca: '', codigo_fornecedor: '',
			observacao: texto(i.observacao, LIMITES.observacaoItem, `Observação de ${rot}`),
		});
	}
	// Itens sem cadastro: como os produtos, mais o que o fornecedor oferece (marca, modelo, descrição da oferta)
	const abertos = new Map((semCadastroCotacao || []).map((x) => [Number(x.id), x]));
	const brutosN = Array.isArray(b.itens_sem_cadastro) ? b.itens_sem_cadastro : [];
	if (brutosN.length > abertos.size) erros.push('A resposta tem mais itens sem cadastro do que a cotação.');
	const vistosN = new Set();
	const semCadastro = [];
	for (const i of brutosN.slice(0, Math.max(abertos.size, 1))) {
		const id = parseInt(i && i.id, 10) || 0;
		const item = abertos.get(id);
		if (!item) { erros.push('Um dos itens sem cadastro não está mais na cotação (já foi cadastrado ou retirado). Recarregue.'); continue; }
		if (vistosN.has(id)) { erros.push(`O item ${item.descricao} está repetido na resposta.`); continue; }
		vistosN.add(id);
		const servico = item.tipo === 'S';
		const rot = item.rotulo || `${item.descricao} (sem cadastro)`;
		const disponivel = i.disponivel === 'N' || i.disponivel === false ? 'N' : 'S';
		const zerar = disponivel === 'N' || recusou;
		const preco = zerar ? 0 : valor(i.preco, LIMITES.preco, servico ? 2 : LIMITES.casasPreco, `Preço de ${rot}`);
		const desconto = zerar ? 0 : valor(i.desconto, LIMITES.desconto, 2, `Desconto de ${rot}`);
		if (desconto > 0 && desconto >= preco) erros.push(`Desconto de ${rot}: precisa ser menor que o preço unitário.`);
		semCadastro.push({
			id, tipo: servico ? 'S' : 'P', disponivel, preco, desconto,
			perc_ipi: servico ? 0 : valor(i.perc_ipi, LIMITES.ipi, 2, `IPI de ${rot}`),
			prazo_entrega_dias: inteiro(i.prazo_entrega_dias, LIMITES.prazo, `Prazo de ${servico ? 'execução' : 'entrega'} de ${rot}`),
			marca: texto(i.marca, LIMITES.marca, `Marca de ${rot}`),
			modelo: texto(i.modelo, LIMITES.modelo, `Modelo de ${rot}`),
			descricao_oferta: texto(i.descricao_oferta, LIMITES.descricaoOferta, `Descrição da oferta de ${rot}`),
			codigo_fornecedor: texto(i.codigo_fornecedor, LIMITES.codigo, `Código no fornecedor de ${rot}`),
			observacao: texto(i.observacao, LIMITES.observacaoItem, `Observação de ${rot}`),
		});
	}
	return { erros, recusou, geral, itens, servicos, semCadastro };
}

/**
 * O que falta para o fornecedor enviar a proposta: cada item com preço ou marcado "não tenho", ao menos um item com
 * preço e o nome de quem responde. `itensCotacao` com { produto, rotulo }.
 */
function pendenciasEnvio(resposta, itensCotacao, servicosCotacao = [], semCadastroCotacao = []) {
	const pend = [];
	if (!resposta.geral.contato_nome) pend.push('Informe o seu nome (quem está respondendo).');
	const porProduto = new Map(resposta.itens.map((i) => [i.produto, i]));
	const semPreco = itensCotacao.filter((i) => {
		const r = porProduto.get(Number(i.produto));
		return !r || (r.disponivel !== 'N' && !(r.preco > 0));
	});
	for (const i of semPreco) pend.push(`${i.rotulo}: informe o preço ou marque "Não tenho".`);
	const porServico = new Map((resposta.servicos || []).map((i) => [i.servico, i]));
	const servicosSemPreco = (servicosCotacao || []).filter((i) => {
		const r = porServico.get(Number(i.servico));
		return !r || (r.disponivel !== 'N' && !(r.preco > 0));
	});
	for (const i of servicosSemPreco) pend.push(`${i.rotulo}: informe o preço ou marque "Não faço".`);
	// Item sem cadastro: preço (com o que está oferecendo) ou "Não tenho"
	const porId = new Map((resposta.semCadastro || []).map((i) => [i.id, i]));
	const semCadastroSemPreco = (semCadastroCotacao || []).filter((i) => {
		const r = porId.get(Number(i.id));
		return !r || (r.disponivel !== 'N' && !(r.preco > 0));
	});
	for (const i of semCadastroSemPreco) pend.push(`${i.rotulo}: informe o preço ou marque "Não tenho".`);
	for (const i of semCadastroCotacao || []) {
		const r = porId.get(Number(i.id));
		if (r && r.disponivel !== 'N' && r.preco > 0 && !r.marca && !r.modelo && !r.descricao_oferta) {
			pend.push(`${i.rotulo}: diga o que está oferecendo (marca, modelo ou descrição da oferta).`);
		}
	}
	const algumPreco = resposta.itens.some((i) => i.preco > 0) || (resposta.servicos || []).some((i) => i.preco > 0) || (resposta.semCadastro || []).some((i) => i.preco > 0);
	if (!semPreco.length && !servicosSemPreco.length && !semCadastroSemPreco.length && !algumPreco) {
		pend.push('Nenhum item tem preço. Se não vai cotar nenhum item, use "Recusar cotação".');
	}
	return pend;
}

module.exports = {
	LIMITES, EMAIL_VALIDO, gerarToken, tokenComFormato, hashToken, mesmoHash, chaveItem, preencherMensagem, celularWhatsapp,
	lerResposta, pendenciasEnvio,
};
