/*
 * Produto e serviço sem cadastro na solicitação e na cotação de compra (SAX Web) — regras sem acesso ao banco, usadas
 * por controllers/compra/solicitacao_sem_cadastro.js, cotacao_sem_cadastro.js, cotacao_compra*.js e cotacao_publica.js;
 * testadas em test/compra/item_sem_cadastro.test.js. Contrato: docs/compras/item_sem_cadastro.md.
 *
 * Decisões de 18/11/2026: o solicitante pede um produto que ainda não existe no cadastro (ex.: uma TV cujo modelo depende
 * das ofertas) com descrição, quantidade e unidade obrigatórias, grupo, especificação, link de referência e anexos
 * opcionais; o comprador cota esse item (ou inclui um direto na cotação), o fornecedor informa no link marca, modelo,
 * descrição da oferta e código e pode anexar foto/ficha; antes de gerar o orçamento o comprador cadastra o produto
 * (009.02) ou serviço (013.02) ou associa a um cadastro existente (029.03), e a API leva o item para as tabelas do
 * desktop (solic_compra, pro_cota/ser_cota, valor_cota). Tudo sem cadastro fica em tabelas só da web
 * (scripts_banco/script_item_sem_cadastro.sql).
 *
 * Chaves: a solicitação de produto sem cadastro é "N-12" (solic_compra_sem_cadastro); a de serviço sem cadastro continua
 * "S-12" (solic_servico com SERVICO = 0). No mapa da cotação o item sem cadastro tem a chave "N:<ID>" (chaveMapa).
 */

const LIMITES = {
	descricao: 255, unidade: 10, especificacao: 5000, escopo: 20000, link: 500, observacao: 2000,
	marca: 60, modelo: 100, descricao_oferta: 500, codigo: 60, observacao_oferta: 500,
	quantidade: 9999999999, quantidade_servico: 99999999.99,
};
const LIMITE_ITENS_COTACAO = 100;
const LIMITE_SOLICITACOES_ITEM = 50;
const LIMITE_ANEXOS = 5;
const MAX_ANEXO = 5 * 1024 * 1024;
// O fornecedor manda só foto e ficha técnica (PDF/imagem); o usuário do sistema também pode mandar Word/Excel
const TIPOS_ANEXO_FORNECEDOR = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const TIPOS_ANEXO = {
	...TIPOS_ANEXO_FORNECEDOR,
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain',
};

const SITUACOES_ITEM = { A: 'Sem cadastro', C: 'Cadastrado' };
const FORMAS_CADASTRO = { N: 'cadastro novo', E: 'associado a um cadastro existente' };

const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return NaN;
	const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN;
};
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const texto = (v) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
const linha = (v) => texto(v).replace(/\s+/g, ' ');
const dataBr = (d) => (dataValida(String(d || '').slice(0, 10)) ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const qtdBr = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0).toLocaleString('pt-BR', { maximumFractionDigits: 5 });

/** Chave do item sem cadastro no mapa da cotação. */
const chaveMapa = (id) => `N:${Number(id)}`;
/** Chave e número exibido da solicitação de produto sem cadastro. */
const chaveSolicitacao = (codigo) => `N-${Number(codigo)}`;

/** Link de referência: vazio ou endereço http(s) válido. Devolve { valor, erro }. */
function lerLink(v, rotulo) {
	const t = texto(v);
	if (!t) return { valor: '', erro: '' };
	if (t.length > LIMITES.link) return { valor: '', erro: `${rotulo}: link de referência com até ${LIMITES.link} caracteres.` };
	let url = null;
	try { url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch (e) { url = null; }
	if (!url || !['http:', 'https:'].includes(url.protocol) || !/\./.test(url.hostname)) return { valor: '', erro: `${rotulo}: o link de referência não é um endereço válido (ex.: https://loja.com.br/produto).` };
	return { valor: url.toString().slice(0, LIMITES.link), erro: '' };
}

/**
 * Solicitação de produto sem cadastro: { sem_cadastro: { descricao, unidade, grupo, especificacao, link_referencia },
 * quantidade, data_expec_receb, observacao } (os campos do produto também são aceitos no próprio item). Descrição,
 * unidade, quantidade e observação (para que é a compra, como a solicitação de produto) obrigatórias. Opções: rotulo,
 * hoje (AAAA-MM-DD), dataAtual (data esperada já gravada: passada continua aceita). Devolve { erros, item }.
 */
function validarSolicitacao(bruto, { rotulo = 'Produto sem cadastro', hoje = '', dataAtual = '' } = {}) {
	const erros = [];
	const b = bruto || {};
	const sc = b.sem_cadastro && typeof b.sem_cadastro === 'object' ? b.sem_cadastro : b;
	const descricao = linha(sc.descricao);
	const unidade = linha(sc.unidade);
	const especificacao = texto(sc.especificacao);
	const link = lerLink(sc.link_referencia, rotulo);
	const quantidade = numero(b.quantidade);
	const data = String(b.data_expec_receb || '').trim();
	const observacao = texto(b.observacao);

	if (!descricao) erros.push(`${rotulo}: descreva o produto que precisa (ex.: TV 50 polegadas 4K).`);
	else if (descricao.length > LIMITES.descricao) erros.push(`${rotulo}: descrição com até ${LIMITES.descricao} caracteres.`);
	if (!unidade) erros.push(`${rotulo}: informe a unidade (UN, CX, PC, M...).`);
	else if (unidade.length > LIMITES.unidade) erros.push(`${rotulo}: unidade com até ${LIMITES.unidade} caracteres.`);
	if (especificacao.length > LIMITES.especificacao) erros.push(`${rotulo}: especificação com até ${LIMITES.especificacao} caracteres.`);
	if (link.erro) erros.push(link.erro);
	if (!Number.isFinite(quantidade) || quantidade <= 0) erros.push(`${rotulo}: informe a quantidade (maior que zero).`);
	else if (quantidade > LIMITES.quantidade) erros.push(`${rotulo}: quantidade acima do limite.`);
	if (data && !dataValida(data)) erros.push(`${rotulo}: data esperada inválida.`);
	else if (data && hoje && data < hoje && data !== dataAtual) erros.push(`${rotulo}: a data esperada não pode ser anterior a hoje.`);
	if (!observacao) erros.push(`${rotulo}: informe a observação (para que é a compra).`);
	else if (observacao.length > LIMITES.observacao) erros.push(`${rotulo}: observação com até ${LIMITES.observacao} caracteres.`);

	return {
		erros,
		item: {
			descricao: descricao.slice(0, LIMITES.descricao), unidade: unidade.slice(0, LIMITES.unidade), grupo: inteiro(sc.grupo),
			especificacao: especificacao.slice(0, LIMITES.especificacao), link_referencia: link.valor,
			quantidade: Number.isFinite(quantidade) ? Math.round(quantidade * 1e5) / 1e5 : 0,
			data_expec_receb: dataValida(data) || null, observacao,
		},
	};
}

/** É uma linha de produto sem cadastro no corpo do POST /solicitacoes_compra? (tipo 'N' ou objeto sem_cadastro). */
const ehLinhaSemCadastro = (b) => !!b && (String(b.tipo || '').toUpperCase() === 'N' || (String(b.tipo || 'P').toUpperCase() !== 'S' && !!b.sem_cadastro && typeof b.sem_cadastro === 'object'));

/**
 * Item sem cadastro da cotação: { id (alteração), tipo ('P' produto | 'S' serviço), descricao, unidade, grupo,
 * especificacao (o escopo, no serviço), quantidade, data_previsao, solicitacoes: [códigos] }. Serviço: quantidade com
 * 2 casas (vai para ser_comp). Devolve { erros, item }.
 */
function validarItemCotacao(bruto, { rotulo = 'Item sem cadastro' } = {}) {
	const erros = [];
	const b = bruto || {};
	const tipo = String(b.tipo || 'P').toUpperCase() === 'S' ? 'S' : 'P';
	const descricao = linha(b.descricao);
	const unidade = linha(b.unidade);
	const especificacao = texto(b.especificacao ?? b.escopo);
	const quantidade = numero(b.quantidade);
	const previsao = String(b.data_previsao || '').trim();
	const maxEsp = tipo === 'S' ? LIMITES.escopo : LIMITES.especificacao;
	const maxQtd = tipo === 'S' ? LIMITES.quantidade_servico : LIMITES.quantidade;
	if (!descricao) erros.push(`${rotulo}: informe a descrição.`);
	else if (descricao.length > LIMITES.descricao) erros.push(`${rotulo}: descrição com até ${LIMITES.descricao} caracteres.`);
	if (!unidade) erros.push(`${rotulo}: informe a unidade.`);
	else if (unidade.length > LIMITES.unidade) erros.push(`${rotulo}: unidade com até ${LIMITES.unidade} caracteres.`);
	if (especificacao.length > maxEsp) erros.push(`${rotulo}: ${tipo === 'S' ? 'escopo' : 'especificação'} com até ${maxEsp.toLocaleString('pt-BR')} caracteres.`);
	if (!Number.isFinite(quantidade) || quantidade <= 0) erros.push(`${rotulo}: a quantidade deve ser maior que zero.`);
	else if (quantidade > maxQtd) erros.push(`${rotulo}: quantidade acima do limite.`);
	else if (tipo === 'S' && Math.abs(quantidade * 100 - Math.round(quantidade * 100)) > 1e-6) erros.push(`${rotulo}: a quantidade de serviço aceita até 2 casas decimais.`);
	if (previsao && !dataValida(previsao)) erros.push(`${rotulo}: data desejada inválida.`);
	const solicitacoes = [...new Set((Array.isArray(b.solicitacoes) ? b.solicitacoes : [])
		.map((x) => inteiro(String(x).replace(/^[NS]-?/i, ''))).filter(Boolean))];
	if (solicitacoes.length > LIMITE_SOLICITACOES_ITEM) erros.push(`${rotulo}: até ${LIMITE_SOLICITACOES_ITEM} solicitações juntadas no mesmo item.`);
	const casas = tipo === 'S' ? 100 : 1e6;
	return {
		erros,
		item: {
			id: inteiro(b.id), tipo, descricao: descricao.slice(0, LIMITES.descricao), unidade: unidade.slice(0, LIMITES.unidade), grupo: inteiro(b.grupo),
			especificacao: especificacao.slice(0, maxEsp), quantidade: Number.isFinite(quantidade) ? Math.round(quantidade * casas) / casas : 0,
			data_previsao: dataValida(previsao) || '', solicitacoes: solicitacoes.slice(0, LIMITE_SOLICITACOES_ITEM),
		},
	};
}

/**
 * Junta solicitações sem cadastro (do mesmo tipo) num item da cotação: soma as quantidades, usa a descrição da primeira,
 * a unidade comum (diferentes = a da primeira, com aviso), o grupo comum, as especificações com a origem e a menor data.
 * `lista` = [{ codigo, tipo ('N' produto | 'S' serviço), descricao, unidade, grupo, especificacao, quantidade, data }].
 * Devolve { item, avisos }.
 */
function juntar(lista) {
	const itens = (lista || []).filter(Boolean);
	if (!itens.length) return { item: null, avisos: [] };
	const servico = itens[0].tipo === 'S';
	const avisos = [];
	const unidades = [...new Set(itens.map((s) => linha(s.unidade).toUpperCase()).filter(Boolean))];
	if (unidades.length > 1) avisos.push(`As solicitações têm unidades diferentes (${unidades.join(', ')}): confira a quantidade, que foi somada na unidade ${linha(itens[0].unidade)}.`);
	const grupos = [...new Set(itens.map((s) => inteiro(s.grupo)).filter(Boolean))];
	const datas = itens.map((s) => dataValida(s.data)).filter(Boolean).sort();
	const numeroDe = (s) => `${servico ? 'S' : 'N'}-${s.codigo}`;
	const especs = itens.filter((s) => texto(s.especificacao));
	const casas = servico ? 100 : 1e6;
	return {
		item: {
			tipo: servico ? 'S' : 'P',
			descricao: linha(itens[0].descricao).slice(0, LIMITES.descricao),
			unidade: linha(itens[0].unidade).slice(0, LIMITES.unidade),
			grupo: grupos.length === 1 ? grupos[0] : 0,
			especificacao: (itens.length === 1 ? texto(itens[0].especificacao) : especs.map((s) => `Solicitação ${numeroDe(s)}: ${texto(s.especificacao)}`).join('\n\n'))
				.slice(0, servico ? LIMITES.escopo : LIMITES.especificacao),
			quantidade: Math.round(itens.reduce((t, s) => t + (Number(s.quantidade) || 0), 0) * casas) / casas,
			data_previsao: datas[0] || '',
			solicitacoes: itens.map((s) => Number(s.codigo)),
		},
		avisos,
	};
}

/** Observação da oferta copiada para cotacao_resposta_item (modelo e descrição da oferta antes da observação). */
function observacaoDaOferta(o) {
	const partes = [o.modelo ? `Modelo: ${texto(o.modelo)}` : '', o.descricao_oferta ? `Oferta: ${texto(o.descricao_oferta)}` : '', texto(o.observacao)].filter(Boolean);
	return partes.join(' · ').slice(0, LIMITES.observacao_oferta);
}

/**
 * Ofertas do item sem cadastro levadas para as tabelas do desktop depois do cadastro/associação. `ofertas` = linhas de
 * cotacao_item_sem_cadastro_valor ({ fornecedor, disponivel, preco, desconto, perc_ipi, prazo_entrega_dias, marcado,
 * marca, modelo, descricao_oferta, codigo_fornecedor, observacao, no_mapa }); `fornecedores` = os da cotação na ordem.
 * Devolve, por fornecedor da cotação, { fornecedor, seq, valor, desconto, marcado, resposta } — valor_cota com o preço
 * só das ofertas que estão no mapa (rascunho do fornecedor = 0, como o rascunho dos outros itens) e a escolha mantida;
 * resposta = linha de cotacao_resposta_item (null sem oferta). Serviço: preço e desconto em 2 casas e sem IPI/marca.
 */
function paraTabelasDesktop(ofertas, fornecedores, { tipo = 'P' } = {}) {
	const servico = tipo === 'S';
	const porFornecedor = new Map((ofertas || []).map((o) => [Number(o.fornecedor), o]));
	const casas = (v, n) => Math.round((Number(v) || 0) * 10 ** n) / 10 ** n;
	return (fornecedores || []).map((f, i) => {
		const cod = Number(f.fornecedor ?? f);
		const o = porFornecedor.get(cod);
		const noMapa = !!o && o.no_mapa !== 'N';
		const indisponivel = !!o && o.disponivel === 'N';
		const valor = noMapa && !indisponivel ? casas(o.preco, servico ? 2 : 7) : 0;
		return {
			fornecedor: cod, seq: i + 1, valor, desconto: noMapa && !indisponivel ? casas(o.desconto, 2) : 0,
			marcado: noMapa && o.marcado === 'S' && valor > 0 ? 'S' : 'N',
			resposta: o ? {
				disponivel: indisponivel ? 'N' : 'S', preco: indisponivel ? 0 : casas(o.preco, servico ? 2 : 7), desconto: indisponivel ? 0 : casas(o.desconto, 2),
				perc_ipi: servico ? 0 : casas(o.perc_ipi, 2), prazo_entrega_dias: Number(o.prazo_entrega_dias) || 0,
				marca: servico ? '' : texto(o.marca).slice(0, LIMITES.marca), codigo_fornecedor: servico ? '' : texto(o.codigo_fornecedor).slice(0, LIMITES.codigo),
				observacao: observacaoDaOferta(o),
			} : null,
		};
	});
}

/** Oferta escolhida (MARCADO) do item, ou a única com preço; null sem nenhuma. */
function ofertaEscolhida(ofertas) {
	const validas = (ofertas || []).filter((o) => o.no_mapa !== 'N' && o.disponivel !== 'N' && Number(o.preco) > 0);
	return validas.find((o) => o.marcado === 'S') || (validas.length === 1 ? validas[0] : null);
}

/**
 * Sugestão do cadastro rápido a partir do item e da oferta escolhida: descrição (a descrição da oferta ou a do item com
 * marca e modelo), especificação na "Informação", grupo, unidade (sigla), marca (texto) e o código no fornecedor.
 */
function sugestao(item, oferta) {
	const o = oferta || {};
	const marca = texto(o.marca);
	const modelo = texto(o.modelo);
	const doItem = [linha(item.descricao), marca && !linha(item.descricao).toLowerCase().includes(marca.toLowerCase()) ? marca : '', modelo].filter(Boolean).join(' ');
	const descricao = (linha(o.descricao_oferta) || doItem).slice(0, item.tipo === 'S' ? LIMITES.descricao : 150);
	const informacao = [texto(item.especificacao), texto(o.descricao_oferta) && texto(o.descricao_oferta) !== descricao ? `Oferta do fornecedor: ${texto(o.descricao_oferta)}` : ''].filter(Boolean).join('\n\n');
	return {
		descricao, grupo: inteiro(item.grupo) || 0, unidade: linha(item.unidade), marca_texto: marca, modelo, informacao,
		codigo_fornecedor: texto(o.codigo_fornecedor), fornecedor: Number(o.fornecedor) || 0,
	};
}

/**
 * Avisos ao solicitante (sino) quando o item sem cadastro vira um produto/serviço do cadastro: um por solicitante,
 * sem avisar quem fez. `lista` = [{ codigo, tipo ('N' | 'S'), solicitante, descricao, solic_compra }]; `cadastro` =
 * { tipo ('P'|'S'), codigo, descricao }; `cotacao` = número. Devolve [{ usuario, dados }] para notificacao.criar.
 */
function notificacoes(lista, { cadastro, cotacao = 0, usuario = 0 } = {}) {
	const porSolicitante = new Map();
	for (const s of lista || []) {
		const solicitante = Number(s && s.solicitante) || 0;
		if (!solicitante || solicitante === Number(usuario)) continue;
		if (!porSolicitante.has(solicitante)) porSolicitante.set(solicitante, []);
		porSolicitante.get(solicitante).push(s);
	}
	const servico = cadastro && cadastro.tipo === 'S';
	const alvo = `${servico ? 'o serviço' : 'o produto'} ${cadastro.codigo} - ${linha(cadastro.descricao)}`;
	return [...porSolicitante.entries()].map(([solicitante, itens]) => {
		const um = itens.length === 1;
		const numero1 = `${itens[0].tipo === 'S' ? 'S' : 'N'}-${itens[0].codigo}`;
		const link = um
			? (servico ? `purchase/purchase_requests/servico/view/${itens[0].codigo}` : (Number(itens[0].solic_compra) ? `purchase/purchase_requests/view/${itens[0].solic_compra}` : `purchase/purchase_requests/sem_cadastro/view/${itens[0].codigo}`))
			: 'purchase/purchase_requests';
		return {
			usuario: solicitante,
			dados: {
				tipo: 'COMPRA',
				titulo: um ? `Solicitação ${numero1}: o item agora está no cadastro` : `${itens.length} solicitações suas agora estão no cadastro`,
				mensagem: `${um ? `Seu pedido de ${linha(itens[0].descricao)} (solicitação ${numero1})` : `${itens.length} pedidos seus (${itens.slice(0, 5).map((i) => linha(i.descricao)).join('; ')})`} ${um ? 'virou' : 'viraram'} ${alvo}${cotacao ? ` e ${um ? 'segue' : 'seguem'} na cotação ${cotacao}` : ''}.`
					+ (!servico && um && Number(itens[0].solic_compra) ? ` O número da solicitação passou a ser ${itens[0].solic_compra}.` : ''),
				link,
				registroTabela: servico ? 'solic_servico' : (um && Number(itens[0].solic_compra) ? 'solic_compra' : 'solic_compra_sem_cadastro'),
				registroId: um ? (servico ? itens[0].codigo : (Number(itens[0].solic_compra) || itens[0].codigo)) : '',
			},
		};
	});
}

/** Avisos de atender/rejeitar a solicitação de produto sem cadastro (como regras.notificacoes da de produto). */
function notificacoesSituacao(lista, situacao, { usuario = 0, origem = '' } = {}) {
	if (!['A', 'R'].includes(situacao)) return [];
	const porSolicitante = new Map();
	for (const s of lista || []) {
		const solicitante = Number(s && s.solicitante) || 0;
		if (!solicitante || solicitante === Number(usuario)) continue;
		if (!porSolicitante.has(solicitante)) porSolicitante.set(solicitante, []);
		porSolicitante.get(solicitante).push(s);
	}
	const verbo = situacao === 'A' ? 'atendida' : 'rejeitada';
	return [...porSolicitante.entries()].map(([solicitante, itens]) => {
		const um = itens.length === 1;
		const motivos = situacao === 'R' ? [...new Set(itens.map((i) => texto(i.motivo)).filter(Boolean))] : [];
		return {
			usuario: solicitante,
			dados: {
				tipo: 'COMPRA',
				titulo: um ? `Solicitação ${chaveSolicitacao(itens[0].codigo)} ${verbo}` : `${itens.length} solicitações sem cadastro ${verbo}s`,
				mensagem: `${um ? `Sua solicitação ${chaveSolicitacao(itens[0].codigo)} foi ${verbo}` : `${itens.length} solicitações suas foram ${verbo}s`}${origem ? ` ${origem}` : ''}: `
					+ `${itens.slice(0, 5).map((i) => linha(i.descricao)).join('; ')}${itens.length > 5 ? ` e mais ${itens.length - 5}` : ''}.${motivos.length ? ` Motivo: ${motivos.join(' / ')}` : ''}`,
				link: um ? `purchase/purchase_requests/sem_cadastro/view/${itens[0].codigo}` : 'purchase/purchase_requests',
				registroTabela: 'solic_compra_sem_cadastro',
				registroId: um ? itens[0].codigo : '',
			},
		};
	});
}

/** Texto do log da solicitação de produto sem cadastro (rótulos iguais aos da tela). */
function paraLogSolicitacao(s) {
	if (!s) return null;
	const nome = (cod, t) => (Number(cod) > 0 ? `${cod}${t ? ` - ${String(t).trim()}` : ''}` : '');
	return {
		empresa: nome(s.filial, s.empresa), solicitante: nome(s.solicitante, s.solicitante_nome),
		descricao: linha(s.descricao), unidade: linha(s.unidade), grupo: nome(s.grupo, s.grupo_nome), especificacao: texto(s.especificacao),
		link_referencia: texto(s.link_referencia),
		quantidade: s.quantidade !== undefined && s.quantidade !== null ? qtdBr(s.quantidade) : '',
		data_expec_receb: dataBr(s.data_expec_receb), data_prevista: dataBr(s.data_prevista), justificativa_urgencia: texto(s.justificativa_urgencia),
		observacao: texto(s.observacao),
		situacao: { W: 'Aguardando', A: 'Atendida', R: 'Rejeitada' }[s.situacao] || s.situacao || '',
		motivo_rejeicao: texto(s.motivo_rejeicao),
		retrabalho: s.retrabalho_texto || '',
		produto: Number(s.produto) ? nome(s.produto, s.produto_descricao) : '',
		anexos: (s.anexos || []).map((a) => `${a.nome}${a.enviar_fornecedor === 'S' ? ' (vai ao fornecedor)' : ''}`).join('; '),
	};
}

const ROTULOS_SOLICITACAO = {
	empresa: 'Empresa', solicitante: 'Solicitante', descricao: 'Descrição (produto sem cadastro)', unidade: 'Unidade', grupo: 'Grupo',
	especificacao: 'Especificação', link_referencia: 'Link de referência', quantidade: 'Quantidade', data_expec_receb: 'Data esperada',
	data_prevista: 'Data prevista (prazo normal de compra)', justificativa_urgencia: 'Justificativa da urgência',
	observacao: 'Observação', situacao: 'Situação', motivo_rejeicao: 'Motivo da rejeição', retrabalho: 'Retrabalho', produto: 'Produto do cadastro', anexos: 'Anexos',
};

/** Itens sem cadastro da cotação no texto do log (uma linha por item). */
function descreverItens(itens) {
	return (itens || []).map((i) => `${qtdBr(i.quantidade)} ${i.unidade || ''} ${i.tipo === 'S' ? 'serviço' : 'produto'} sem cadastro "${linha(i.descricao)}"`
		+ `${i.data_previsao ? ` (para ${dataBr(i.data_previsao)})` : ''}${(i.solicitacoes || []).length ? ` [solicitações ${i.solicitacoes.map((x) => `${i.tipo === 'S' ? 'S' : 'N'}-${x}`).join(', ')}]` : ''}`
		.replace(/\s+/g, ' ').trim()).join('; ');
}

/** Oferta no texto do log (marca, modelo, preço...). */
function descreverOferta(o) {
	if (!o) return '';
	if (o.disponivel === 'N') return 'não tem o item';
	const n = (v) => Number(v) || 0;
	const moeda = (v) => `R$ ${n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
	return [n(o.preco) ? moeda(o.preco) : '', n(o.desconto) ? `desc. ${moeda(o.desconto)}/un` : '', n(o.perc_ipi) ? `IPI ${n(o.perc_ipi)}%` : '',
		n(o.prazo_entrega_dias) ? `${o.prazo_entrega_dias} dias` : '', o.marca ? `marca ${o.marca}` : '', o.modelo ? `modelo ${o.modelo}` : '',
		o.descricao_oferta ? `oferta: ${o.descricao_oferta}` : '', o.codigo_fornecedor ? `cód. ${o.codigo_fornecedor}` : ''].filter(Boolean).join(' · ');
}

/**
 * Anexo enviado (usuário ou fornecedor): { nome, conteudo (base64 ou data URL) }. `fornecedor` restringe a foto e PDF.
 * Devolve { erro, anexo: { nome, tipo, tamanho, conteudo: Buffer } }. O tipo vem da extensão e é conferido pelo início do
 * arquivo (assinatura) para imagem e PDF.
 */
function lerAnexo(a, { fornecedor = false } = {}) {
	const nome = texto(a && a.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150) || 'anexo';
	const ext = (nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1];
	const tipos = fornecedor ? TIPOS_ANEXO_FORNECEDOR : TIPOS_ANEXO;
	const tipo = ext ? tipos[ext.toLowerCase()] : null;
	if (!tipo) return { erro: `O arquivo ${nome} não é de um tipo aceito (${fornecedor ? 'foto JPG, PNG, WEBP ou GIF, ou PDF' : 'PDF, imagem, Word, Excel ou texto'}).` };
	let conteudo = null;
	try { conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
	if (!conteudo || !conteudo.length) return { erro: `O arquivo ${nome} está vazio.` };
	if (conteudo.length > MAX_ANEXO) return { erro: `O arquivo ${nome} passa de 5 MB.` };
	const inicio = conteudo.subarray(0, 12).toString('hex').toUpperCase();
	const confere = {
		'application/pdf': inicio.startsWith('25504446'),
		'image/jpeg': inicio.startsWith('FFD8'),
		'image/png': inicio.startsWith('89504E47'),
		'image/gif': inicio.startsWith('47494638'),
		'image/webp': inicio.startsWith('52494646') && conteudo.subarray(8, 12).toString('ascii') === 'WEBP',
	};
	if (confere[tipo] === false) return { erro: `O conteúdo do arquivo ${nome} não é ${tipo === 'application/pdf' ? 'um PDF' : 'uma imagem'} válido.` };
	return { erro: '', anexo: { nome, tipo, tamanho: conteudo.length, conteudo } };
}

/** Vários anexos novos (usuário): [{ nome, conteudo, enviar_fornecedor }], com o limite por registro. */
function lerAnexos(lista, { existentes = 0, rotulo = 'Anexos' } = {}) {
	const erros = [];
	const anexos = [];
	const brutos = Array.isArray(lista) ? lista : [];
	if (existentes + brutos.length > LIMITE_ANEXOS) erros.push(`${rotulo}: até ${LIMITE_ANEXOS} arquivos.`);
	for (const a of brutos.slice(0, LIMITE_ANEXOS)) {
		const r = lerAnexo(a);
		if (r.erro) { erros.push(`${rotulo}: ${r.erro}`); continue; }
		anexos.push({ ...r.anexo, enviar: a && (a.enviar_fornecedor === false || a.enviar_fornecedor === 'N') ? 'N' : 'S' });
	}
	return { erros, anexos };
}

module.exports = {
	LIMITES, LIMITE_ITENS_COTACAO, LIMITE_SOLICITACOES_ITEM, LIMITE_ANEXOS, MAX_ANEXO, TIPOS_ANEXO, TIPOS_ANEXO_FORNECEDOR,
	SITUACOES_ITEM, FORMAS_CADASTRO, ROTULOS_SOLICITACAO,
	chaveMapa, chaveSolicitacao, lerLink, validarSolicitacao, ehLinhaSemCadastro, validarItemCotacao, juntar, observacaoDaOferta,
	paraTabelasDesktop, ofertaEscolhida, sugestao, notificacoes, notificacoesSituacao, paraLogSolicitacao, descreverItens,
	descreverOferta, lerAnexo, lerAnexos, texto, linha, inteiro, numero, dataValida, dataBr, qtdBr,
};
