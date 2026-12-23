const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('../../services/compras/item_sem_cadastro');

/*
 * Compras > Cotações: itens sem cadastro (produto ou serviço que ainda não existe no cadastro) — decisões de 18/11/2026,
 * contrato em docs/compras/item_sem_cadastro.md. Tabelas só da web (scripts_banco/script_item_sem_cadastro.sql):
 * cotacao_item_sem_cadastro (o item), cotacao_item_sem_cadastro_valor (a oferta de cada fornecedor) e
 * compra_sem_cadastro_anexo (fotos e fichas). Nada sem cadastro vai para pro_cota/ser_cota/valor_cota: o desktop
 * (CadCotacao.pas) apaga e regrava essas tabelas e leria um item com produto 0.
 *
 * Usado por cotacao_compra.js (leitura, validação e gravação junto com a cotação, no corpo `itens_sem_cadastro`),
 * cotacao_compra_acoes.js (respostas, vencedores, geração, cancelar, reabrir, duplicar, excluir) e cotacao_publica.js
 * (link do fornecedor). Endpoints próprios (rotas em routes/compra/cotacoes_compra.js):
 *
 *   GET    /cotacoes_compra/:id/itens_sem_cadastro/:item/sugestao_cadastro   029.01  dados do cadastro rápido pela oferta escolhida
 *   POST   /cotacoes_compra/:id/itens_sem_cadastro/:item/cadastrar           029.03 + 009.02 (produto) / 013.02 (serviço)
 *   POST   /cotacoes_compra/:id/itens_sem_cadastro/:item/associar            029.03  { produto } ou { servico }
 *   POST   /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos              029.03  { nome, conteudo, enviar_fornecedor }
 *   GET    /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos/:anexo       029.01  o arquivo
 *   DELETE /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos/:anexo       029.03
 *
 * Cadastrar/associar (na mesma transação): para cada solicitação juntada ainda aguardando, a de produto vira uma
 * solic_compra normal ligada à cotação (a original guarda o produto e o número dela) e a de serviço recebe o serviço
 * (solic_servico.SERVICO); o item entra em pro_cota (ou ser_cota + cotacao_servico_complemento), as ofertas vão para
 * valor_cota (com a escolha) e cotacao_resposta_item, e o item fica com SITUACAO 'C'. Daí em diante segue como hoje.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	const data = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
	return { data, dataHora: `${data} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` };
}
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;
const lista = (l) => (l && l.length ? l : [0]);
const idsDe = (texto) => String(texto || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0);

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

const LOG_ITEM = {
	tabela: 'cotacao_item_sem_cadastro', entidade: 'Item sem cadastro da cotação de compra',
	rotulos: {
		cotacao: 'Cotação', tipo: 'Tipo', descricao: 'Descrição', situacao: 'Situação', cadastro: 'Cadastro', solicitacoes: 'Solicitações',
		anexo: 'Anexo', oferta: 'Oferta escolhida',
	},
};

/* ---------- Leitura ---------- */

/**
 * Itens sem cadastro da cotação (abertos e já cadastrados), com as solicitações juntadas, as ofertas e os anexos (sem o
 * conteúdo). Devolve { itens, ofertas } — `ofertas` só dos abertos e só as que vão para o mapa (rascunho do fornecedor
 * fica de fora, como o rascunho dos outros itens), no formato do mapa ({ tipo, sem_cadastro, fornecedor, preco, ... }).
 */
async function carregarItens(codigo, transaction) {
	const linhas = await consultar(`
		SELECT i.ID id, i.TIPO tipo, i.SEQUENCIA sequencia, i.DESCRICAO descricao, i.UNIDADE unidade, i.GRUPO grupo,
		       IF(i.TIPO = 'S', (SELECT CONVERT(TRIM(g.NOME) USING utf8mb4) FROM ${PUB()}.cad_sgru g WHERE g.CODIGO = i.GRUPO AND i.GRUPO > 0),
		          (SELECT CONVERT(TRIM(g.NOME) USING utf8mb4) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = i.GRUPO AND i.GRUPO > 0)) grupo_nome,
		       i.ESPECIFICACAO especificacao, i.QUANTIDADE quantidade, DATE_FORMAT(i.DATA_PREVISAO, '%Y-%m-%d') data_previsao, i.SOLICITACOES solicitacoes,
		       i.SITUACAO situacao, i.COD_CADASTRO cod_cadastro, i.FORMA_CADASTRO forma_cadastro, DATE_FORMAT(i.CADASTRADO_EM, '%Y-%m-%d %H:%i') cadastrado_em,
		       (SELECT CONVERT(${nomeColaborador('v')} USING utf8mb4) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = i.CADASTRADO_POR AND i.CADASTRADO_POR > 0) cadastrado_por_nome,
		       IF(i.TIPO = 'S', (SELECT CONVERT(TRIM(s.APLICACAO) USING utf8mb4) FROM ${PUB()}.cad_serv s WHERE s.CODIGO = i.COD_CADASTRO AND i.COD_CADASTRO > 0),
		          (SELECT CONVERT(TRIM(p.DESCRICAO) USING utf8mb4) FROM ${PUB()}.cad_prod p WHERE p.CODIGO = i.COD_CADASTRO AND i.COD_CADASTRO > 0)) cadastro_descricao,
		       (SELECT CONVERT(${nomeColaborador('v')} USING utf8mb4) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = i.CRIADO_POR AND i.CRIADO_POR > 0) incluido_por_nome
		  FROM ${PRI()}.cotacao_item_sem_cadastro i
		 WHERE i.COTACAO = :codigo ORDER BY i.SEQUENCIA, i.ID`, { codigo }, transaction);
	if (!linhas.length) return { itens: [], ofertas: [] };
	const ids = linhas.map((l) => Number(l.id));
	const idsN = [...new Set(linhas.filter((l) => l.tipo !== 'S').flatMap((l) => idsDe(l.solicitacoes)))];
	const idsS = [...new Set(linhas.filter((l) => l.tipo === 'S').flatMap((l) => idsDe(l.solicitacoes)))];
	const [ofertasBrutas, anexosItem, anexosN, anexosS, solicN, solicS] = await Promise.all([
		consultar(`SELECT v.ITEM item, v.FORNECEDOR fornecedor, v.DISPONIVEL disponivel, v.VALOR preco, v.DESCONTO desconto, v.PERC_IPI perc_ipi,
			v.PRAZO_ENTREGA_DIAS prazo_entrega_dias, v.MARCADO marcado, v.MARCA marca, v.MODELO modelo, v.DESCRICAO_OFERTA descricao_oferta,
			v.CODIGO_FORNECEDOR codigo_fornecedor, v.OBSERVACAO observacao, v.RESPOSTA_WEB resposta_web, v.NO_MAPA no_mapa,
			DATE_FORMAT(v.ALTERADO_EM, '%Y-%m-%d %H:%i') alterado_em
			FROM ${PRI()}.cotacao_item_sem_cadastro_valor v WHERE v.ITEM IN (:ids)`, { ids }, transaction),
		consultar(`SELECT a.ID id, a.ORIGEM_ID item, a.ENVIADO_POR enviado_por, a.FORNECEDOR fornecedor, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho,
			a.ENVIAR_FORNECEDOR enviar_fornecedor, DATE_FORMAT(a.CRIADO_EM, '%Y-%m-%d %H:%i') criado_em
			FROM ${PRI()}.compra_sem_cadastro_anexo a WHERE a.ORIGEM = 'I' AND a.ORIGEM_ID IN (:ids) ORDER BY a.ID`, { ids }, transaction),
		idsN.length ? consultar(`SELECT a.ID id, a.ORIGEM_ID solicitacao, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho, a.ENVIAR_FORNECEDOR enviar_fornecedor
			FROM ${PRI()}.compra_sem_cadastro_anexo a WHERE a.ORIGEM = 'S' AND a.ORIGEM_ID IN (:idsN) ORDER BY a.ID`, { idsN }, transaction) : [],
		idsS.length ? consultar(`SELECT a.ID id, a.SOLICITACAO solicitacao, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho, a.ENVIAR_FORNECEDOR enviar_fornecedor
			FROM ${PRI()}.solic_servico_anexo a WHERE a.SOLICITACAO IN (:idsS) ORDER BY a.ID`, { idsS }, transaction) : [],
		idsN.length ? consultar(`SELECT n.CODIGO codigo, n.SITUACAO situacao, n.LIG_ID_COTACAO cotacao, n.PRODUTO produto, n.SOLIC_COMPRA solic_compra,
			DATE_FORMAT(n.DATA, '%Y-%m-%d') data, n.QUANTIDADE quantidade, n.UNIDADE unidade, n.SOLICITANTE solicitante,
			(SELECT CONVERT(${nomeColaborador('v')} USING utf8mb4) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = n.SOLICITANTE AND n.SOLICITANTE > 0) solicitante_nome
			FROM ${PRI()}.solic_compra_sem_cadastro n WHERE n.CODIGO IN (:idsN)`, { idsN }, transaction) : [],
		idsS.length ? consultar(`SELECT ss.CODIGO codigo, ss.SITUACAO situacao, ss.LIG_ID_COTACAO cotacao, ss.SERVICO servico, DATE_FORMAT(ss.DATA, '%Y-%m-%d') data,
			ss.QUANTIDADE quantidade, ss.UNIDADE unidade, ss.SOLICITANTE solicitante,
			(SELECT ${nomeColaborador('v')} FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0) solicitante_nome
			FROM ${PRI()}.solic_servico ss WHERE ss.CODIGO IN (:idsS)`, { idsS }, transaction) : [],
	]);
	const porN = new Map(solicN.map((x) => [Number(x.codigo), x]));
	const porS = new Map(solicS.map((x) => [Number(x.codigo), x]));
	const anexoSolicN = new Map();
	for (const a of anexosN) { const k = Number(a.solicitacao); if (!anexoSolicN.has(k)) anexoSolicN.set(k, []); anexoSolicN.get(k).push(a); }
	const anexoSolicS = new Map();
	for (const a of anexosS) { const k = Number(a.solicitacao); if (!anexoSolicS.has(k)) anexoSolicS.set(k, []); anexoSolicS.get(k).push(a); }
	const ofertaDe = (o, tipo) => ({
		tipo, sem_cadastro: Number(o.item), fornecedor: Number(o.fornecedor), preco: numero(o.preco), desconto: numero(o.desconto),
		perc_ipi: tipo === 'S' ? 0 : numero(o.perc_ipi), prazo_entrega_dias: numero(o.prazo_entrega_dias), marcado: o.marcado === 'S' ? 'S' : 'N',
		marca: o.marca || '', modelo: o.modelo || '', descricao_oferta: o.descricao_oferta || '', codigo_fornecedor: o.codigo_fornecedor || '',
		observacao: o.observacao || '', disponivel: o.disponivel === 'N' ? 'N' : 'S', resposta_web: o.resposta_web === 'S', no_mapa: o.no_mapa === 'N' ? 'N' : 'S',
		alterado_em: o.alterado_em || null,
	});
	const tipoDoItem = new Map(linhas.map((l) => [Number(l.id), l.tipo === 'S' ? 'S' : 'P']));
	const todasOfertas = ofertasBrutas.map((o) => ofertaDe(o, tipoDoItem.get(Number(o.item))));
	const itens = linhas.map((l) => {
		const id = Number(l.id);
		const tipo = l.tipo === 'S' ? 'S' : 'P';
		const solic = idsDe(l.solicitacoes);
		const prefixo = tipo === 'S' ? 'S' : 'N';
		const anexos = [
			...anexosItem.filter((a) => Number(a.item) === id).map((a) => ({
				id: Number(a.id), origem: 'item', nome: a.nome, tipo: a.tipo, tamanho: Number(a.tamanho) || 0, criado_em: a.criado_em,
				enviado_por: a.enviado_por === 'F' ? 'fornecedor' : 'usuario', fornecedor: Number(a.fornecedor) || null, enviar_fornecedor: a.enviar_fornecedor === 'S' ? 'S' : 'N',
			})),
			...solic.flatMap((sid) => ((tipo === 'S' ? anexoSolicS : anexoSolicN).get(sid) || []).map((a) => ({
				id: Number(a.id), origem: tipo === 'S' ? 'solicitacao_servico' : 'solicitacao', solicitacao: `${prefixo}-${sid}`, nome: a.nome, tipo: a.tipo,
				tamanho: Number(a.tamanho) || 0, enviado_por: 'usuario', fornecedor: null, enviar_fornecedor: a.enviar_fornecedor === 'S' ? 'S' : 'N',
			}))),
		];
		const ofertas = l.situacao === 'A' ? todasOfertas.filter((o) => o.sem_cadastro === id) : [];
		return {
			id, chave: regras.chaveMapa(id), sem_cadastro: id, tipo, sequencia: Number(l.sequencia) || 0, descricao: l.descricao, unidade: l.unidade,
			grupo: Number(l.grupo) || 0, grupo_nome: l.grupo_nome || '', especificacao: l.especificacao || '', quantidade: numero(l.quantidade),
			data_previsao: regras.dataValida(l.data_previsao) || '', solicitacoes: solic,
			solicitacoes_info: solic.map((sid) => {
				const so = (tipo === 'S' ? porS : porN).get(sid);
				if (!so) return { codigo: sid, numero: `${prefixo}-${sid}`, situacao: null, excluida: true };
				return {
					codigo: sid, numero: `${prefixo}-${sid}`, situacao: so.situacao, data: so.data, quantidade: numero(so.quantidade), unidade: so.unidade || '',
					solicitante: Number(so.solicitante) || 0, solicitante_nome: so.solicitante_nome || '', ligada: Number(so.cotacao) > 0,
					...(tipo === 'S' ? {} : { produto: Number(so.produto) || null, solic_compra: Number(so.solic_compra) || null }),
				};
			}),
			situacao: l.situacao === 'C' ? 'C' : 'A', situacao_nome: regras.SITUACOES_ITEM[l.situacao] || l.situacao,
			cadastro: l.situacao === 'C' ? {
				tipo, codigo: Number(l.cod_cadastro) || 0, descricao: l.cadastro_descricao || '', forma: l.forma_cadastro || '',
				forma_nome: regras.FORMAS_CADASTRO[l.forma_cadastro] || '', por: l.cadastrado_por_nome || '', em: l.cadastrado_em || null,
			} : null,
			incluido_por_nome: l.incluido_por_nome || '',
			oferta_escolhida: l.situacao === 'A' ? regras.ofertaEscolhida(ofertas.filter((o) => o.marcado === 'S')) : null,
			ofertas_rascunho: ofertas.filter((o) => o.no_mapa === 'N').length,
			anexos,
		};
	});
	const abertos = new Set(itens.filter((i) => i.situacao === 'A').map((i) => i.id));
	return { itens, ofertas: todasOfertas.filter((o) => abertos.has(o.sem_cadastro) && o.no_mapa !== 'N') };
}

/** Item sem cadastro aberto, para o mapa (montarMapa). */
const paraMapa = (i) => ({
	tipo: i.tipo, sem_cadastro: i.id, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, grupo: i.grupo,
	especificacao: i.especificacao, data_previsao: i.data_previsao, solicitacoes: i.solicitacoes,
});

/* ---------- Validação e gravação junto com a cotação ---------- */

/**
 * Valida `itens_sem_cadastro` do corpo da cotação. `atual` = cotação gravada (alteração): itens com `id` precisam ser
 * dela e estar abertos (os já cadastrados não voltam). As solicitações juntadas: de produto (N-12, solic_compra_sem_cadastro)
 * ou de serviço (S-12, solic_servico com SERVICO = 0), aguardando, da empresa da cotação, ainda sem cadastro e livres (ou
 * já desta cotação); cada solicitação em um item só. Erros vão para `erros`; devolve os itens prontos para gravar.
 */
async function validar(brutos, { filial, atual = null, erros }) {
	const lista = Array.isArray(brutos) ? brutos : [];
	if (lista.length > regras.LIMITE_ITENS_COTACAO) erros.push(`A cotação pode ter até ${regras.LIMITE_ITENS_COTACAO} itens sem cadastro.`);
	const lidos = lista.slice(0, regras.LIMITE_ITENS_COTACAO).map((b, n) => {
		const r = regras.validarItemCotacao(b, { rotulo: `Item sem cadastro da linha ${n + 1}` });
		erros.push(...r.erros);
		return r.item;
	});
	const atuais = new Map(((atual && atual.itens_sem_cadastro) || []).map((i) => [i.id, i]));
	const codigoAtual = atual ? Number(atual.codigo) : 0;
	const gruposP = [...new Set(lidos.filter((i) => i.tipo === 'P' && i.grupo).map((i) => i.grupo))];
	const gruposS = [...new Set(lidos.filter((i) => i.tipo === 'S' && i.grupo).map((i) => i.grupo))];
	const idsN = [...new Set(lidos.filter((i) => i.tipo === 'P').flatMap((i) => i.solicitacoes))];
	const idsS = [...new Set(lidos.filter((i) => i.tipo === 'S').flatMap((i) => i.solicitacoes))];
	const servicoSql = require('./solicitacao_servico').SQL_EM_COTACAO;
	const [gp, gs, sn, ss] = await Promise.all([
		gruposP.length ? consultar(`SELECT CODIGO c FROM ${PUB()}.cad_pgru WHERE CODIGO IN (:g)`, { g: gruposP }) : [],
		gruposS.length ? consultar(`SELECT CODIGO c FROM ${PUB()}.cad_sgru WHERE CODIGO IN (:g)`, { g: gruposS }) : [],
		idsN.length ? consultar(`SELECT CODIGO codigo, FILIAL filial, SITUACAO situacao, LIG_ID_COTACAO cotacao, PRODUTO produto, SOLIC_COMPRA solic_compra
			FROM ${PRI()}.solic_compra_sem_cadastro WHERE CODIGO IN (:ids)`, { ids: idsN }) : [],
		idsS.length ? consultar(`SELECT ss.CODIGO codigo, ss.FILIAL filial, ss.SITUACAO situacao, ss.LIG_ID_COTACAO cotacao, ss.SERVICO servico,
			IF(${servicoSql('ss')}, 1, 0) em_cotacao FROM ${PRI()}.solic_servico ss WHERE ss.CODIGO IN (:ids)`, { ids: idsS }) : [],
	]);
	const temGP = new Set(gp.map((g) => Number(g.c)));
	const temGS = new Set(gs.map((g) => Number(g.c)));
	const porN = new Map(sn.map((x) => [Number(x.codigo), x]));
	const porS = new Map(ss.map((x) => [Number(x.codigo), x]));
	const usadas = new Set();
	const idsVistos = new Set();
	return lidos.map((i, n) => {
		const rotulo = `Item sem cadastro da linha ${n + 1} (${i.descricao || 'sem descrição'})`;
		if (i.id) {
			const a = atuais.get(i.id);
			if (!a) erros.push(`${rotulo}: o item ${i.id} não é desta cotação.`);
			else if (a.situacao !== 'A') erros.push(`${rotulo}: o item já foi cadastrado como ${a.cadastro ? `${a.cadastro.codigo} - ${a.cadastro.descricao}` : 'item do cadastro'} e agora é um item normal da cotação.`);
			else if (a.tipo !== i.tipo) erros.push(`${rotulo}: não dá para trocar um ${a.tipo === 'S' ? 'serviço' : 'produto'} sem cadastro por ${i.tipo === 'S' ? 'serviço' : 'produto'}; retire o item e inclua outro.`);
			if (idsVistos.has(i.id)) erros.push(`${rotulo}: o item ${i.id} está repetido.`);
			idsVistos.add(i.id);
		}
		if (i.grupo && !(i.tipo === 'S' ? temGS : temGP).has(i.grupo)) erros.push(`${rotulo}: grupo ${i.grupo} não encontrado no cadastro de ${i.tipo === 'S' ? 'grupos de serviço' : 'grupos de produto'}.`);
		for (const id of i.solicitacoes) {
			const prefixo = i.tipo === 'S' ? 'S' : 'N';
			const chave = `${prefixo}-${id}`;
			if (usadas.has(chave)) { erros.push(`${rotulo}: a solicitação ${chave} está em mais de um item.`); continue; }
			usadas.add(chave);
			const so = (i.tipo === 'S' ? porS : porN).get(id);
			const minha = codigoAtual && Number(so && so.cotacao) === codigoAtual;
			if (!so) erros.push(`${rotulo}: solicitação ${chave} não encontrada.`);
			else if (i.tipo === 'S' && Number(so.servico)) erros.push(`${rotulo}: a solicitação ${chave} já está associada ao serviço ${so.servico}; leve-a para a cotação como serviço do cadastro.`);
			else if (i.tipo === 'P' && (Number(so.produto) || Number(so.solic_compra))) erros.push(`${rotulo}: a solicitação ${chave} já virou o produto ${so.produto}.`);
			else if (!minha && so.situacao !== 'W') erros.push(`${rotulo}: a solicitação ${chave} não está mais aguardando (já foi atendida ou rejeitada).`);
			else if (!minha && Number(so.cotacao) > 0 && (i.tipo === 'P' || Number(so.em_cotacao))) erros.push(`${rotulo}: a solicitação ${chave} já está na cotação ${so.cotacao}.`);
			else if (Number(so.filial) > 0 && filial && Number(so.filial) !== Number(filial)) erros.push(`${rotulo}: a solicitação ${chave} é da empresa ${so.filial}.`);
		}
		return { ...i, solicitacoes: i.solicitacoes.filter((id) => (i.tipo === 'S' ? porS : porN).has(id)) };
	});
}

/**
 * Grava os itens sem cadastro da cotação (dentro da transação da cotação): os abertos que saíram são apagados com as
 * ofertas e os anexos do item; os que continuam mantêm as ofertas; as ofertas e os anexos de fornecedor que saiu da
 * cotação saem também. Liga as solicitações juntadas (LIG_ID_COTACAO) e solta as que saíram (só as aguardando).
 * Devolve os códigos das solicitações de serviço sem cadastro ligadas (o chamador as liga em solic_servico).
 */
async function gravar(codigo, itens, fornecedores, usuario, transaction) {
	if (!Array.isArray(itens)) return [];
	const p = PRI();
	const t = agora().dataHora;
	const manter = itens.filter((i) => i.id).map((i) => i.id);
	// Abertos que saíram da cotação (os cadastrados ficam: são o histórico do item que virou cadastro)
	const saem = (await consultar(`SELECT ID id FROM ${p}.cotacao_item_sem_cadastro WHERE COTACAO = :codigo AND SITUACAO = 'A' AND ID NOT IN (:manter)`,
		{ codigo, manter: lista(manter) }, transaction)).map((x) => Number(x.id));
	if (saem.length) {
		await executar(`DELETE FROM ${p}.cotacao_item_sem_cadastro_valor WHERE ITEM IN (:saem)`, { saem }, transaction);
		await executar(`DELETE FROM ${p}.compra_sem_cadastro_anexo WHERE ORIGEM = 'I' AND ORIGEM_ID IN (:saem)`, { saem }, transaction);
		await executar(`DELETE FROM ${p}.cotacao_item_sem_cadastro WHERE ID IN (:saem)`, { saem }, transaction);
	}
	let sequencia = 0;
	for (const i of itens) {
		const valores = {
			codigo, tipo: i.tipo, sequencia: ++sequencia, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo || 0, especificacao: i.especificacao || '',
			quantidade: i.quantidade, previsao: i.data_previsao || null, solicitacoes: (i.solicitacoes || []).join(',').slice(0, 500), usuario, t,
		};
		if (i.id) {
			await executar(`UPDATE ${p}.cotacao_item_sem_cadastro SET SEQUENCIA = :sequencia, DESCRICAO = :descricao, UNIDADE = :unidade, GRUPO = :grupo,
				ESPECIFICACAO = :especificacao, QUANTIDADE = :quantidade, DATA_PREVISAO = :previsao, SOLICITACOES = :solicitacoes, ALTERADO_POR = :usuario, ALTERADO_EM = :t
				WHERE ID = :id AND COTACAO = :codigo AND SITUACAO = 'A'`, { ...valores, id: i.id }, transaction);
		} else {
			const [id] = await inserir(`INSERT INTO ${p}.cotacao_item_sem_cadastro (COTACAO, TIPO, SEQUENCIA, DESCRICAO, UNIDADE, GRUPO, ESPECIFICACAO, QUANTIDADE,
				DATA_PREVISAO, SOLICITACOES, SITUACAO, CRIADO_POR, CRIADO_EM) VALUES (:codigo, :tipo, :sequencia, :descricao, :unidade, :grupo, :especificacao, :quantidade,
				:previsao, :solicitacoes, 'A', :usuario, :t)`, valores, transaction);
			i.id = Number(id);
		}
	}
	// Ofertas e anexos de fornecedor que saiu da cotação
	const forns = lista((fornecedores || []).map((f) => Number(f.fornecedor ?? f)));
	await executar(`DELETE FROM ${p}.cotacao_item_sem_cadastro_valor WHERE COTACAO = :codigo AND FORNECEDOR NOT IN (:forns)`, { codigo, forns }, transaction);
	await executar(`DELETE a FROM ${p}.compra_sem_cadastro_anexo a JOIN ${p}.cotacao_item_sem_cadastro i ON i.ID = a.ORIGEM_ID AND a.ORIGEM = 'I'
		WHERE i.COTACAO = :codigo AND a.ENVIADO_POR = 'F' AND a.FORNECEDOR NOT IN (:forns)`, { codigo, forns }, transaction);
	// Solicitações de produto sem cadastro: solta as que saíram (aguardando) e liga as dos itens
	await executar(`UPDATE ${p}.solic_compra_sem_cadastro SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W' AND SOLIC_COMPRA = 0`, { codigo }, transaction);
	const ligadasN = itens.filter((i) => i.tipo === 'P').flatMap((i) => i.solicitacoes || []);
	if (ligadasN.length) await executar(`UPDATE ${p}.solic_compra_sem_cadastro SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ligadas) AND SOLIC_COMPRA = 0`, { codigo, ligadas: ligadasN }, transaction);
	return itens.filter((i) => i.tipo === 'S').flatMap((i) => i.solicitacoes || []);
}

/**
 * Depois de regravar pro_cota (gravarEstrutura solta as solic_compra da cotação e liga só a do item): as solic_compra
 * criadas pelo cadastro de um item sem cadastro juntado (várias solicitações num item) voltam a ficar ligadas.
 */
async function religarConvertidas(codigo, produtos, transaction) {
	if (!produtos || !produtos.length) return;
	const p = PRI();
	const convertidos = await consultar(`SELECT SOLICITACOES s, COD_CADASTRO produto FROM ${p}.cotacao_item_sem_cadastro
		WHERE COTACAO = :codigo AND TIPO = 'P' AND SITUACAO = 'C' AND COD_CADASTRO IN (:produtos)`, { codigo, produtos }, transaction);
	const ids = convertidos.flatMap((x) => idsDe(x.s));
	if (!ids.length) return;
	await executar(`UPDATE ${p}.solic_compra s JOIN ${p}.solic_compra_sem_cadastro n ON n.SOLIC_COMPRA = s.CODIGO
		SET s.LIG_ID_COTACAO = :codigo WHERE n.CODIGO IN (:ids) AND s.SITUACAO = 'W' AND s.PRODUTO IN (:produtos)`, { codigo, ids, produtos }, transaction);
}

/* ---------- Respostas e vencedores ---------- */

/**
 * Grava as ofertas do fornecedor para os itens sem cadastro (resposta digitada pelo comprador ou enviada no link). `noMapa`
 * false = rascunho do fornecedor (não vai para o mapa). Sem preço, a oferta deixa de ser a escolhida.
 */
async function gravarOfertas(cotacao, fornecedor, ofertas, { noMapa = true, respondidoPor = null } = {}, transaction) {
	const p = PRI();
	for (const o of ofertas || []) {
		await executar(`INSERT INTO ${p}.cotacao_item_sem_cadastro_valor (ITEM, COTACAO, FORNECEDOR, DISPONIVEL, VALOR, DESCONTO, PERC_IPI, PRAZO_ENTREGA_DIAS, MARCADO,
				MARCA, MODELO, DESCRICAO_OFERTA, CODIGO_FORNECEDOR, OBSERVACAO, RESPOSTA_WEB, NO_MAPA, ALTERADO_EM)
			SELECT i.ID, :cotacao, :fornecedor, :disponivel, :preco, :desconto, :ipi, :prazo, 'N', :marca, :modelo, :oferta, :cod, :obs, :web, :noMapa, :agora
			  FROM ${p}.cotacao_item_sem_cadastro i WHERE i.ID = :item AND i.COTACAO = :cotacao AND i.SITUACAO = 'A'
			ON DUPLICATE KEY UPDATE DISPONIVEL = VALUES(DISPONIVEL), VALOR = VALUES(VALOR), DESCONTO = VALUES(DESCONTO), PERC_IPI = VALUES(PERC_IPI),
				PRAZO_ENTREGA_DIAS = VALUES(PRAZO_ENTREGA_DIAS), MARCA = VALUES(MARCA), MODELO = VALUES(MODELO), DESCRICAO_OFERTA = VALUES(DESCRICAO_OFERTA),
				CODIGO_FORNECEDOR = VALUES(CODIGO_FORNECEDOR), OBSERVACAO = VALUES(OBSERVACAO), RESPOSTA_WEB = VALUES(RESPOSTA_WEB), NO_MAPA = VALUES(NO_MAPA),
				MARCADO = IF(VALUES(VALOR) > 0 AND VALUES(NO_MAPA) = 'S', MARCADO, 'N'), ALTERADO_EM = VALUES(ALTERADO_EM)`, {
			item: o.id, cotacao, fornecedor, disponivel: o.disponivel, preco: o.preco, desconto: o.desconto, ipi: o.perc_ipi, prazo: o.prazo_entrega_dias,
			marca: o.marca, modelo: o.modelo, oferta: o.descricao_oferta, cod: o.codigo_fornecedor, obs: o.observacao,
			web: respondidoPor === 'F' ? 'S' : 'N', noMapa: noMapa ? 'S' : 'N', agora: agora().dataHora,
		}, transaction);
	}
}

/** Escolhe (MARCADO) o fornecedor do item sem cadastro; null desmarca. */
async function gravarVencedor(cotacao, item, fornecedor, transaction) {
	await executar(`UPDATE ${PRI()}.cotacao_item_sem_cadastro_valor SET MARCADO = IF(FORNECEDOR = :fornecedor AND VALOR > 0 AND NO_MAPA = 'S', 'S', 'N')
		WHERE COTACAO = :cotacao AND ITEM = :item`, { cotacao, item, fornecedor: fornecedor || 0 }, transaction);
}

/** SQL: fornecedores com oferta escolhida em item sem cadastro aberto ainda sem orçamento (a cotação não pode ser aprovada). */
const SQL_ESCOLHIDOS_ABERTOS = () => `SELECT COUNT(DISTINCT v.FORNECEDOR) n FROM ${PRI()}.cotacao_item_sem_cadastro_valor v
	JOIN ${PRI()}.cotacao_item_sem_cadastro i ON i.ID = v.ITEM AND i.SITUACAO = 'A'
	WHERE v.COTACAO = :codigo AND v.MARCADO = 'S' AND v.VALOR > 0`;

/* ---------- Cancelar, reabrir, excluir, duplicar ---------- */

/** Ao cancelar: as solicitações de produto sem cadastro que aguardavam ficam livres (o item guarda o vínculo para reabrir). */
async function aoCancelar(codigo, transaction) {
	await executar(`UPDATE ${PRI()}.solic_compra_sem_cadastro SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W' AND SOLIC_COMPRA = 0`, { codigo }, transaction);
}

/** Ao reabrir a cancelada: as solicitações dos itens abertos que ainda aguardam e estão livres voltam para esta cotação. */
async function aoReabrir(k, transaction) {
	const abertos = (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A');
	const idsN = abertos.filter((i) => i.tipo === 'P').flatMap((i) => i.solicitacoes);
	const idsS = abertos.filter((i) => i.tipo === 'S').flatMap((i) => i.solicitacoes);
	if (idsN.length) {
		await executar(`UPDATE ${PRI()}.solic_compra_sem_cadastro SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ids) AND SITUACAO = 'W' AND LIG_ID_COTACAO = 0 AND SOLIC_COMPRA = 0`,
			{ codigo: k.codigo, ids: idsN }, transaction);
	}
	if (idsS.length) {
		await executar(`UPDATE ${PRI()}.solic_servico SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ids) AND SITUACAO = 'W' AND LIG_ID_COTACAO = 0 AND SERVICO = 0`,
			{ codigo: k.codigo, ids: idsS }, transaction);
	}
}

/** Ao excluir as cotações: apaga os itens, as ofertas e os anexos dos itens; as solicitações voltam a aguardar sem cotação. */
async function aoExcluir(codigos, transaction) {
	const p = PRI();
	const r = { codigos };
	await executar(`DELETE a FROM ${p}.compra_sem_cadastro_anexo a JOIN ${p}.cotacao_item_sem_cadastro i ON i.ID = a.ORIGEM_ID AND a.ORIGEM = 'I' WHERE i.COTACAO IN (:codigos)`, r, transaction);
	await executar(`DELETE FROM ${p}.cotacao_item_sem_cadastro_valor WHERE COTACAO IN (:codigos)`, r, transaction);
	await executar(`DELETE FROM ${p}.cotacao_item_sem_cadastro WHERE COTACAO IN (:codigos)`, r, transaction);
	await executar(`UPDATE ${p}.solic_compra_sem_cadastro SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO IN (:codigos) AND SITUACAO = 'W' AND SOLIC_COMPRA = 0`, r, transaction);
}

/** Itens abertos para a cotação duplicada: sem solicitações e sem ofertas. */
const paraDuplicar = (k) => (k.itens_sem_cadastro || []).filter((i) => i.situacao === 'A').map((i) => ({
	id: 0, tipo: i.tipo, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo, especificacao: i.especificacao, quantidade: i.quantidade,
	data_previsao: '', solicitacoes: [],
}));

/* ---------- Endpoints: cadastrar, associar, sugestão e anexos ---------- */

const cot = () => require('./cotacao_compra').interno;
const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;

/** Cotação visível e o item; responde e devolve null se não der. `aberta` exige a cotação em aberto e o item sem cadastro. */
async function cotacaoEItem(req, res, { chave = 'consultar', acao = 'consultar cotações de compra', aberta = false } = {}) {
	const c = cot();
	if (!(await c.exigir(req, res, chave, acao))) return null;
	const k = await c.carregar(codigoDe(req), { visivel: await c.visibilidade(req, 'c') });
	if (!k) { res.status(404).json({ message: 'Cotação de compra não encontrada.' }); return null; }
	const item = (k.itens_sem_cadastro || []).find((i) => i.id === (parseInt(req.params.item, 10) || 0));
	if (!item) { res.status(404).json({ message: 'Item sem cadastro não encontrado nesta cotação.' }); return null; }
	if (aberta && k.situacao !== 'EA') { res.status(409).json({ message: `A cotação ${k.codigo} não está em aberto (${k.situacao_nome}). Reabra a cotação antes.` }); return null; }
	if (aberta && item.situacao !== 'A') {
		res.status(409).json({ message: `O item "${item.descricao}" já foi ${item.cadastro && item.cadastro.forma === 'E' ? 'associado' : 'cadastrado'}: ${item.cadastro ? `${item.cadastro.codigo} - ${item.cadastro.descricao}` : ''}.` });
		return null;
	}
	return { k, item };
}

/** Oferta escolhida do item com o nome do fornecedor. */
function ofertaDoItem(k, item) {
	const ofertas = (k.ofertas || []).filter((o) => o.sem_cadastro === item.id);
	const o = regras.ofertaEscolhida(ofertas);
	if (!o) return null;
	const f = k.fornecedores.find((x) => x.fornecedor === o.fornecedor);
	return { ...o, fornecedor_nome: f ? f.nome : '' };
}

/** Dados pré-preenchidos do cadastro rápido (produto: corpo do POST /produto; serviço: do mini-cadastro de serviços). */
async function montarSugestao(k, item) {
	const oferta = ofertaDoItem(k, item);
	const s = regras.sugestao(item, oferta);
	if (item.tipo === 'S') {
		const padroes = await require('../../services/compras/servico').padroesCadastro().catch(() => ({ exige_modelo_marca: false }));
		const corpo = { descricao: s.descricao, grupo: s.grupo || undefined };
		const faltam = [];
		if (!corpo.grupo) faltam.push('grupo');
		if (padroes.exige_modelo_marca) faltam.push('marca', 'modelo');
		return { tipo: 'S', servico: corpo, oferta, faltam, exige_modelo_marca: !!padroes.exige_modelo_marca };
	}
	const pub = PUB();
	const [[unidade], [marca], regrasCadastro] = await Promise.all([
		s.unidade ? consultar(`SELECT CODIGO codigo, TRIM(SIGLA) sigla FROM ${pub}.cad_unid WHERE UPPER(TRIM(SIGLA)) = UPPER(:sigla) ORDER BY CODIGO LIMIT 1`, { sigla: s.unidade }) : [[]],
		s.marca_texto ? consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${pub}.cad_pmar WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:marca) ORDER BY CODIGO LIMIT 1`, { marca: s.marca_texto }) : [[]],
		require('./produto_vinculos').regras().catch(() => ({})),
	]);
	const corpo = {
		descricao: s.descricao, aplicacao: s.informacao || s.descricao, grupo: s.grupo || undefined, marca: marca ? Number(marca.codigo) : undefined,
		tipo: regrasCadastro.tipo_padrao ?? undefined, num_original: s.modelo ? s.modelo.slice(0, 80) : undefined,
		unidades: unidade ? [{ codunid: Number(unidade.codigo), fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'S' }] : [],
		fornecedores: s.fornecedor ? [{ fornecedor: s.fornecedor, cod_prod: s.codigo_fornecedor }] : undefined,
	};
	const faltam = ['class_fiscal'];
	if (!corpo.grupo) faltam.push('grupo');
	if (corpo.tipo === undefined) faltam.push('tipo');
	if (!corpo.unidades.length) faltam.push('unidades');
	return {
		tipo: 'P', produto: corpo, oferta, faltam,
		avisos: [
			!unidade && s.unidade ? `A unidade "${s.unidade}" não está no cadastro de unidades de medida: escolha a unidade do produto.` : '',
			!marca && s.marca_texto ? `A marca "${s.marca_texto}" não está no cadastro de marcas: escolha uma marca ou deixe em branco.` : '',
		].filter(Boolean),
	};
}

/** GET /cotacoes_compra/:id/itens_sem_cadastro/:item/sugestao_cadastro (029.01). */
async function sugestaoCadastro(req, res) {
	try {
		const x = await cotacaoEItem(req, res);
		if (!x) return;
		const [s, podeProduto, podeServico] = await Promise.all([
			montarSugestao(x.k, x.item),
			helper.verificarPermissao('009.02', req.userId), helper.verificarPermissao('013.02', req.userId),
		]);
		res.json({ ...s, item: x.item, permissoes: { cadastrar: x.item.tipo === 'S' ? podeServico : podeProduto, associar: await helper.verificarPermissao('029.03', req.userId) } });
	} catch (erro) {
		console.error('Erro na sugestão de cadastro do item sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao montar os dados do cadastro.' });
	}
}

/** res falso para reaproveitar o controller do cadastro de produto (create) sem duplicar as regras dele. */
function respostaCapturada() {
	const r = { status: 200, corpo: undefined };
	const res = {
		status(c) { r.status = c; return res; }, json(b) { r.corpo = b; return res; }, send(b) { r.corpo = b; return res; },
		set() { return res; }, setHeader() { return res; },
	};
	return { r, res };
}

/** Confere se o produto/serviço pode entrar na cotação no lugar do item; devolve o motivo ou ''. */
async function bloqueioDoAlvo(k, item, alvo, { novo = false } = {}) {
	if (item.tipo === 'S') {
		if (!alvo) return 'serviço não encontrado no cadastro';
		if (!novo && alvo.ativo === 'N') return `o serviço ${alvo.codigo} - ${alvo.descricao} está inativo`;
		if ((k.servicos || []).some((x) => x.servico === alvo.codigo)) return `o serviço ${alvo.codigo} - ${alvo.descricao} já está nesta cotação (a cotação tem uma linha por serviço, como o MaestriaTech desktop): ajuste a quantidade e o escopo do serviço que já está nela e retire este item`;
		return '';
	}
	if (!alvo) return 'produto não encontrado no cadastro';
	if (!novo && alvo.ativo === 'N') return `o produto ${alvo.codigo} - ${alvo.descricao} está inativo`;
	if (Number(alvo.grade) > 0) return `o produto ${alvo.codigo} - ${alvo.descricao} tem grade e é cotado pelo MaestriaTech desktop`;
	if ((k.itens || []).some((x) => x.produto === alvo.codigo)) return `o produto ${alvo.codigo} - ${alvo.descricao} já está nesta cotação (um item por produto): ajuste a quantidade do item que já está nela e retire este`;
	return '';
}

async function lerProdutoAlvo(codigo) {
	const [p] = codigo ? await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, COALESCE(p.GRADE, 0) grade,
		(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1) unidade
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO = :codigo`, { codigo }) : [];
	return p ? { ...p, codigo: Number(p.codigo) } : null;
}

async function lerServicoAlvo(codigo) {
	const s = codigo ? await require('../../services/compras/servico').ler(codigo) : null;
	return s ? { ...s, codigo: Number(s.codigo) } : null;
}

/**
 * Leva o item para as tabelas do desktop (numa transação): solicitações, pro_cota/ser_cota, valor_cota e
 * cotacao_resposta_item com as ofertas e a escolha; item SITUACAO 'C'. `alvo` = { codigo, descricao } do cadastro;
 * `forma` 'N' (cadastro novo) ou 'E' (existente). Devolve { solicitacoesCriadas, convertidas } para log e avisos.
 */
async function converter(req, k, item, alvo, forma) {
	const p = PRI();
	const usuario = Number(req.userId) || 0;
	const t = agora().dataHora;
	const resultado = { criadas: [], convertidas: [] };
	await db_principal.transaction(async (transaction) => {
		const [trava] = await consultar(`SELECT SITUACAO s FROM ${p}.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo: k.codigo }, transaction);
		if (!trava || trava.s !== 'EA') throw Object.assign(new Error('fechada'), { status: 409, message: `A cotação ${k.codigo} não está mais em aberto.` });
		const [it] = await consultar(`SELECT SITUACAO s, SOLICITACOES sol, QUANTIDADE q FROM ${p}.cotacao_item_sem_cadastro WHERE ID = :id AND COTACAO = :codigo FOR UPDATE`,
			{ id: item.id, codigo: k.codigo }, transaction);
		if (!it || it.s !== 'A') throw Object.assign(new Error('mudou'), { status: 409, message: 'Outro usuário acabou de cadastrar ou retirar este item. Atualize a tela.' });
		const solicitacoes = idsDe(it.sol);
		const fornecedores = await consultar(`SELECT FORNECEDOR fornecedor, SEQUENCIA seq FROM ${p}.for_cota WHERE COTACAO = :codigo ORDER BY SEQUENCIA, CODIGO`, { codigo: k.codigo }, transaction);
		const ofertas = await consultar(`SELECT FORNECEDOR fornecedor, DISPONIVEL disponivel, VALOR preco, DESCONTO desconto, PERC_IPI perc_ipi,
			PRAZO_ENTREGA_DIAS prazo_entrega_dias, MARCADO marcado, MARCA marca, MODELO modelo, DESCRICAO_OFERTA descricao_oferta,
			CODIGO_FORNECEDOR codigo_fornecedor, OBSERVACAO observacao, NO_MAPA no_mapa
			FROM ${p}.cotacao_item_sem_cadastro_valor WHERE ITEM = :id`, { id: item.id }, transaction);
		const linhas = regras.paraTabelasDesktop(ofertas, fornecedores, { tipo: item.tipo });
		const prodServ = item.tipo === 'S' ? 'S' : 'P';
		if (item.tipo === 'S') {
			const [dup] = await consultar(`SELECT 1 x FROM ${p}.ser_cota WHERE COTACAO = :codigo AND SERVICO = :servico`, { codigo: k.codigo, servico: alvo.codigo }, transaction);
			if (dup) throw Object.assign(new Error('dup'), { status: 422, message: `O serviço ${alvo.codigo} - ${alvo.descricao} já está nesta cotação.` });
			const aguardando = solicitacoes.length ? await consultar(`SELECT CODIGO codigo, SOLICITANTE solicitante, DESCRICAO_LIVRE descricao FROM ${p}.solic_servico
				WHERE CODIGO IN (:ids) AND SITUACAO = 'W' AND SERVICO = 0 FOR UPDATE`, { ids: solicitacoes }, transaction) : [];
			if (aguardando.length) {
				await executar(`UPDATE ${p}.solic_servico SET SERVICO = :servico, LIG_ID_COTACAO = :codigo, ASSOCIADO_POR = :usuario, ASSOCIADO_EM = :t, ALTERADO_POR = :usuario, ALTERADO_EM = :t
					WHERE CODIGO IN (:ids)`, { servico: alvo.codigo, codigo: k.codigo, usuario, t, ids: aguardando.map((x) => x.codigo) }, transaction);
			}
			resultado.convertidas = aguardando.map((x) => ({ codigo: Number(x.codigo), tipo: 'S', solicitante: Number(x.solicitante) || 0, descricao: x.descricao }));
			const [{ seq }] = await consultar(`SELECT COALESCE(MAX(SEQUENCIA), 0) + 1 seq FROM ${p}.ser_cota WHERE COTACAO = :codigo`, { codigo: k.codigo }, transaction);
			await executar(`INSERT INTO ${p}.ser_cota (COTACAO, SERVICO, SEQUENCIA, QUANTIDADE) VALUES (:codigo, :servico, :seq, :quantidade)`,
				{ codigo: k.codigo, servico: alvo.codigo, seq, quantidade: Math.round(numero(it.q) * 100) / 100 }, transaction);
			await executar(`INSERT INTO ${p}.cotacao_servico_complemento (COTACAO, SERVICO, ESCOPO, UNIDADE, LOCAL_EXECUCAO, DATA_DESEJADA, SOLICITACOES)
				VALUES (:codigo, :servico, :escopo, :unidade, '', :data, :solicitacoes)
				ON DUPLICATE KEY UPDATE ESCOPO = VALUES(ESCOPO), UNIDADE = VALUES(UNIDADE), DATA_DESEJADA = VALUES(DATA_DESEJADA), SOLICITACOES = VALUES(SOLICITACOES)`, {
				codigo: k.codigo, servico: alvo.codigo, escopo: item.especificacao || item.descricao, unidade: item.unidade, data: item.data_previsao || null,
				solicitacoes: aguardando.map((x) => x.codigo).join(',').slice(0, 500),
			}, transaction);
		} else {
			const [dup] = await consultar(`SELECT 1 x FROM ${p}.pro_cota WHERE COTACAO = :codigo AND PRODUTO = :produto`, { codigo: k.codigo, produto: alvo.codigo }, transaction);
			if (dup) throw Object.assign(new Error('dup'), { status: 422, message: `O produto ${alvo.codigo} - ${alvo.descricao} já está nesta cotação.` });
			const aguardando = solicitacoes.length ? await consultar(`SELECT CODIGO codigo, DATE_FORMAT(DATA, '%Y-%m-%d') data, FILIAL filial, SOLICITANTE solicitante, DESCRICAO descricao,
				QUANTIDADE quantidade, OBSERVACAO observacao, DATE_FORMAT(DATA_EXPEC_RECEB, '%Y-%m-%d') data_expec_receb, RETRABALHO_ID retrabalho_id,
				DATE_FORMAT(DATA_PREVISTA, '%Y-%m-%d') data_prevista, JUSTIFICATIVA_URGENCIA justificativa_urgencia
				FROM ${p}.solic_compra_sem_cadastro WHERE CODIGO IN (:ids) AND SITUACAO = 'W' AND SOLIC_COMPRA = 0 AND PRODUTO = 0 FOR UPDATE`, { ids: solicitacoes }, transaction) : [];
			for (const s of aguardando) {
				// A solicitação normal (desktop) com a data, o solicitante e a quantidade pedidos; a original guarda o número dela
				const [id] = await inserir(`INSERT INTO ${p}.solic_compra (DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB, DATA_PREVISTA, JUSTIFICATIVA_URGENCIA, LIG_ID_COTACAO, RETRABALHO_ID)
					VALUES (:data, :filial, :solicitante, :produto, :quantidade, CONVERT(:observacao USING latin1), 'W', 'M', :dataEsperada, :dataPrevista, :justificativa, :codigo, :retrabalho)`, {
					dataPrevista: s.data_prevista || null, justificativa: s.justificativa_urgencia || null,
					retrabalho: s.retrabalho_id || null,
					data: s.data, filial: s.filial, solicitante: s.solicitante, produto: alvo.codigo, quantidade: s.quantidade,
					observacao: paraLatin1(`${regras.texto(s.observacao)} (solicitação sem cadastro N-${s.codigo}: ${regras.linha(s.descricao)})`).slice(0, 2000),
					dataEsperada: regras.dataValida(s.data_expec_receb) || null, codigo: k.codigo,
				}, transaction);
				await executar(`UPDATE ${p}.solic_compra_sem_cadastro SET PRODUTO = :produto, SOLIC_COMPRA = :id, LIG_ID_COTACAO = :codigo, ASSOCIADO_POR = :usuario, ASSOCIADO_EM = :t,
					ALTERADO_POR = :usuario, ALTERADO_EM = :t WHERE CODIGO = :codigo_n`, { produto: alvo.codigo, id, codigo: k.codigo, usuario, t, codigo_n: s.codigo }, transaction);
				resultado.criadas.push({ codigo: Number(id), origem: Number(s.codigo), filial: s.filial, solicitante: Number(s.solicitante) || 0, quantidade: numero(s.quantidade), data_expec_receb: s.data_expec_receb, observacao: s.observacao });
				resultado.convertidas.push({ codigo: Number(s.codigo), tipo: 'N', solicitante: Number(s.solicitante) || 0, descricao: s.descricao, solic_compra: Number(id) });
			}
			const [{ seq }] = await consultar(`SELECT COALESCE(MAX(SEQUENCIA), 0) + 1 seq FROM ${p}.pro_cota WHERE COTACAO = :codigo`, { codigo: k.codigo }, transaction);
			await executar(`INSERT INTO ${p}.pro_cota (COTACAO, PRODUTO, SEQUENCIA, QUANTIDADE, DATA_PREVISAO, LIG_ID_SOLICITACAO, PERC_ICMS)
				VALUES (:codigo, :produto, :seq, :quantidade, :previsao, :solicitacao, 0)`, {
				codigo: k.codigo, produto: alvo.codigo, seq, quantidade: numero(it.q), previsao: item.data_previsao ? regras.dataBr(item.data_previsao) : '',
				solicitacao: resultado.criadas.length ? resultado.criadas[0].codigo : 0,
			}, transaction);
		}
		// Ofertas: valor_cota (o que o desktop e o mapa leem) para cada fornecedor da cotação e a resposta da web
		for (const l of linhas) {
			await executar(`INSERT INTO ${p}.valor_cota (COTACAO, PROD_SERV, COD_PROD_SERV, FORNECEDOR, SEQ_FORN, VALOR, DESCONTO, MARCADO)
				VALUES (:codigo, :ps, :item, :fornecedor, :seq, :valor, :desconto, :marcado)
				ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), DESCONTO = VALUES(DESCONTO), MARCADO = VALUES(MARCADO), SEQ_FORN = VALUES(SEQ_FORN)`,
			{ codigo: k.codigo, ps: prodServ, item: alvo.codigo, fornecedor: l.fornecedor, seq: l.seq, valor: l.valor, desconto: l.desconto, marcado: l.marcado }, transaction);
			if (!l.resposta) continue;
			const r = l.resposta;
			await executar(`INSERT INTO ${p}.cotacao_resposta_item (COTACAO, FORNECEDOR, PROD_SERV, COD_PROD_SERV, DISPONIVEL, PRECO, DESCONTO, PERC_IPI,
					PRAZO_ENTREGA_DIAS, MARCA, CODIGO_FORNECEDOR, OBSERVACAO, ALTERADO_EM)
				VALUES (:codigo, :fornecedor, :ps, :item, :disponivel, :preco, :desconto, :ipi, :prazo, :marca, :cod, :obs, :t)
				ON DUPLICATE KEY UPDATE DISPONIVEL = VALUES(DISPONIVEL), PRECO = VALUES(PRECO), DESCONTO = VALUES(DESCONTO), PERC_IPI = VALUES(PERC_IPI),
					PRAZO_ENTREGA_DIAS = VALUES(PRAZO_ENTREGA_DIAS), MARCA = VALUES(MARCA), CODIGO_FORNECEDOR = VALUES(CODIGO_FORNECEDOR), OBSERVACAO = VALUES(OBSERVACAO),
					ALTERADO_EM = VALUES(ALTERADO_EM)`, {
				codigo: k.codigo, fornecedor: l.fornecedor, ps: prodServ, item: alvo.codigo, disponivel: r.disponivel, preco: r.preco, desconto: r.desconto,
				ipi: r.perc_ipi, prazo: r.prazo_entrega_dias, marca: r.marca, cod: r.codigo_fornecedor, obs: r.observacao, t,
			}, transaction);
		}
		await executar(`UPDATE ${p}.cotacao_item_sem_cadastro SET SITUACAO = 'C', COD_CADASTRO = :alvo, FORMA_CADASTRO = :forma, CADASTRADO_POR = :usuario, CADASTRADO_EM = :t,
			ALTERADO_POR = :usuario, ALTERADO_EM = :t WHERE ID = :id`, { alvo: alvo.codigo, forma, usuario, t, id: item.id }, transaction);
		resultado.escolhida = linhas.find((l) => l.marcado === 'S') || null;
	});
	return resultado;
}

/** Log, avisos e resposta depois de converter. */
async function depoisDeConverter(req, res, k, item, alvo, forma, resultado) {
	const tipoNome = item.tipo === 'S' ? 'serviço' : 'produto';
	const verbo = forma === 'N' ? 'cadastrado como' : 'associado ao';
	const nomes = new Map(k.fornecedores.map((f) => [f.fornecedor, f.nome]));
	const descricaoLog = `item sem cadastro "${item.descricao}" ${verbo} ${tipoNome} ${alvo.codigo} - ${alvo.descricao}`;
	await auditoria.registrar(req, {
		...LOG_ITEM, registroId: item.id, acao: 'A', descricao: descricaoLog.slice(0, 200),
		antes: { situacao: regras.SITUACOES_ITEM.A, cadastro: '' },
		depois: {
			situacao: regras.SITUACOES_ITEM.C, cadastro: `${alvo.codigo} - ${alvo.descricao} (${regras.FORMAS_CADASTRO[forma]})`,
			oferta: resultado.escolhida ? `${nomes.get(resultado.escolhida.fornecedor) || resultado.escolhida.fornecedor}` : '',
		},
	}).catch((e) => console.error('Auditoria do item sem cadastro:', e.message));
	await auditoria.registrar(req, {
		...cot().LOG, registroId: k.codigo, acao: 'A', descricao: descricaoLog.slice(0, 200),
		antes: { itens_sem_cadastro: regras.descreverItens([item]) },
		depois: { itens_sem_cadastro: '', [item.tipo === 'S' ? 'servicos' : 'itens']: `${regras.qtdBr(item.quantidade)} ${item.unidade} ${tipoNome} ${alvo.codigo} - ${alvo.descricao}` },
	}).catch((e) => console.error('Auditoria da cotação:', e.message));
	// Solicitações: a de produto ganhou a solic_compra normal (inclusão) e a original foi associada; a de serviço, associada
	const solic = require('./solicitacao_compra');
	for (const s of resultado.criadas) {
		await auditoria.registrar(req, {
			...solic.LOG, registroId: s.codigo, acao: 'I', descricao: `criada pelo cadastro da solicitação sem cadastro N-${s.origem} na cotação ${k.codigo}`,
			depois: { produto: `${alvo.codigo} - ${alvo.descricao}`, quantidade: regras.qtdBr(s.quantidade), situacao: 'Aguardando', observacao: regras.texto(s.observacao) },
		}).catch((e) => console.error('Auditoria da solicitação criada:', e.message));
	}
	for (const s of resultado.convertidas) {
		const log = s.tipo === 'S' ? require('./solicitacao_servico').LOG : { tabela: 'solic_compra_sem_cadastro', entidade: 'Solicitação de produto sem cadastro', rotulos: regras.ROTULOS_SOLICITACAO };
		await auditoria.registrar(req, {
			...log, registroId: s.codigo, acao: 'A', descricao: `${verbo} ${tipoNome} ${alvo.codigo} - ${alvo.descricao} na cotação ${k.codigo}${s.solic_compra ? ` (agora é a solicitação ${s.solic_compra})` : ''}`.slice(0, 200),
			antes: s.tipo === 'S' ? { servico: '' } : { produto: '' }, depois: s.tipo === 'S' ? { servico: `${alvo.codigo} - ${alvo.descricao}` } : { produto: `${alvo.codigo} - ${alvo.descricao}` },
		}).catch((e) => console.error('Auditoria da solicitação sem cadastro:', e.message));
	}
	for (const n of regras.notificacoes(resultado.convertidas, { cadastro: { tipo: item.tipo, codigo: alvo.codigo, descricao: alvo.descricao }, cotacao: k.codigo, usuario: Number(req.userId) || 0 })) {
		await notificacao.criar(n.usuario, n.dados).catch((e) => console.error('Aviso do item sem cadastro:', e.message));
	}
	return res.json({
		message: `"${item.descricao}" ${forma === 'N' ? 'foi cadastrado como' : 'foi associado ao'} ${tipoNome} ${alvo.codigo} - ${alvo.descricao} e agora é um item normal da cotação${resultado.escolhida ? ', com a oferta escolhida mantida' : ''}.`,
		item: item.id, tipo: item.tipo, [item.tipo === 'S' ? 'servico' : 'produto']: alvo.codigo, descricao: alvo.descricao, forma,
		solicitacoes_criadas: resultado.criadas.map((s) => ({ codigo: s.codigo, origem: `N-${s.origem}` })),
		solicitacoes_associadas: resultado.convertidas.map((s) => `${s.tipo === 'S' ? 'S' : 'N'}-${s.codigo}`),
	});
}

function responderErro(res, erro, contexto) {
	if (erro && erro.status && erro.status < 500) return res.status(erro.status).json({ message: erro.message });
	console.error(`${contexto}:`, erro);
	return res.status(500).json({ message: `${contexto}: erro inesperado.` });
}

/**
 * POST /cotacoes_compra/:id/itens_sem_cadastro/:item/associar — { produto } ou { servico } já cadastrado (029.03).
 * A permissão de alterar a cotação basta: associar não cria cadastro (como "Associar ao cadastro" da solicitação de
 * serviço, que usa a de alterar a solicitação).
 */
async function associar(req, res) {
	try {
		const x = await cotacaoEItem(req, res, { chave: 'alterar', acao: 'associar itens sem cadastro da cotação', aberta: true });
		if (!x) return;
		const { k, item } = x;
		const b = req.body || {};
		const codigo = regras.inteiro(item.tipo === 'S' ? b.servico : b.produto);
		if (!codigo) return res.status(422).json({ message: `Escolha o ${item.tipo === 'S' ? 'serviço' : 'produto'} do cadastro.`, erros: [`Escolha o ${item.tipo === 'S' ? 'serviço' : 'produto'} do cadastro.`] });
		const alvo = item.tipo === 'S' ? await lerServicoAlvo(codigo) : await lerProdutoAlvo(codigo);
		const motivo = await bloqueioDoAlvo(k, item, alvo);
		if (motivo) return res.status(422).json({ message: `Não foi possível associar: ${motivo}.`, erros: [motivo] });
		const resultado = await converter(req, k, item, alvo, 'E');
		await depoisDeConverter(req, res, k, item, alvo, 'E', resultado);
	} catch (erro) {
		responderErro(res, erro, 'Associar o item sem cadastro');
	}
}

/**
 * POST /cotacoes_compra/:id/itens_sem_cadastro/:item/cadastrar — corpo do cadastro de produto (POST /produto: descricao,
 * tipo, grupo, class_fiscal, unidades...) ou do mini-cadastro de serviço (descricao, grupo, marca, modelo); o que não
 * vier é completado pela sugestão (oferta escolhida). Cadastra pelo mesmo caminho do cadastro (regras, permissão
 * 009.02/013.02, log) e associa o item (029.03). 422 com `problemas` do cadastro; 409 com `confirmar` (código de barras
 * ou referência repetidos: reenviar com confirmar_<chave>: true).
 */
async function cadastrar(req, res) {
	try {
		const x = await cotacaoEItem(req, res, { chave: 'alterar', acao: 'cadastrar itens sem cadastro da cotação', aberta: true });
		if (!x) return;
		const { k, item } = x;
		const sugestao = await montarSugestao(k, item);
		const corpoTela = req.body || {};
		let alvo;
		if (item.tipo === 'S') {
			const ctrl = require('./servico');
			if (!(await helper.verificarPermissao(ctrl.PERMISSAO.novo.codigo, req.userId))) {
				return res.status(403).json({ message: ctrl.mensagemPermissao(ctrl.PERMISSAO.novo), permissao: ctrl.PERMISSAO.novo.codigo });
			}
			const servicos = require('../../services/compras/servico');
			let sv;
			try {
				sv = await servicos.incluir({ ...sugestao.servico, ...corpoTela, ativo: 'S' });
			} catch (erro) {
				if (erro instanceof servicos.ErroServico) return res.status(erro.tipo === 'em_uso' ? 409 : 422).json({ message: erro.message, ...erro.detalhes });
				throw erro;
			}
			await auditoria.registrar(req, { tabela: 'cad_serv', entidade: 'Serviço', rotulos: servicos.ROTULOS, registroId: sv.codigo, acao: 'I',
				depois: servicos.paraLog(sv), descricao: `${sv.descricao} (cadastrado pelo item sem cadastro da cotação ${k.codigo})` });
			alvo = { ...sv, codigo: Number(sv.codigo) };
		} else {
			const cadastro = require('./produto_cadastro');
			if (!(await helper.verificarPermissao(cadastro.PERMISSAO.novo, req.userId))) return cadastro.semPermissao(res, 'cadastrar produtos', 'Novo (009.02)');
			// O mesmo controller do cadastro de produtos (regras, transação, setores, log): nada de regra repetida aqui
			const corpo = { ...sugestao.produto };
			for (const [chave, valor] of Object.entries(corpoTela)) if (valor !== undefined) corpo[chave] = valor;
			const req2 = Object.create(req);
			req2.body = corpo;
			const { r, res: capturada } = respostaCapturada();
			await cadastro.create(req2, capturada);
			if (r.status !== 200 || !r.corpo || !r.corpo.codigo) {
				const corpoErro = r.corpo && typeof r.corpo === 'object' ? r.corpo : { message: String(r.corpo || 'Erro ao cadastrar o produto.') };
				return res.status(r.status === 200 ? 500 : r.status).json({ ...corpoErro, faltam: sugestao.faltam, sugestao: sugestao.produto });
			}
			alvo = { codigo: Number(r.corpo.codigo), descricao: String(r.corpo.descricao || '').trim(), ativo: 'S', grade: 0 };
		}
		const motivo = await bloqueioDoAlvo(k, item, alvo, { novo: true });
		if (motivo) return res.status(422).json({ message: `O ${item.tipo === 'S' ? 'serviço' : 'produto'} ${alvo.codigo} foi cadastrado, mas não entrou na cotação: ${motivo}. Use "Associar" depois de ajustar.`, erros: [motivo], cadastrado: alvo.codigo });
		try {
			const resultado = await converter(req, k, item, alvo, 'N');
			await depoisDeConverter(req, res, k, item, alvo, 'N', resultado);
		} catch (erro) {
			// O cadastro já foi gravado (outra transação): avisa para associar
			if (erro && erro.status && erro.status < 500) {
				return res.status(erro.status).json({ message: `${erro.message} O ${item.tipo === 'S' ? 'serviço' : 'produto'} ${alvo.codigo} - ${alvo.descricao} ficou cadastrado; use "Associar" no item.`, cadastrado: alvo.codigo });
			}
			throw erro;
		}
	} catch (erro) {
		responderErro(res, erro, 'Cadastrar o item sem cadastro');
	}
}

/** POST /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos — { nome, conteudo (base64), enviar_fornecedor } (029.03). */
async function enviarAnexo(req, res) {
	try {
		const x = await cotacaoEItem(req, res, { chave: 'alterar', acao: 'anexar arquivos aos itens da cotação', aberta: true });
		if (!x) return;
		const doItem = x.item.anexos.filter((a) => a.origem === 'item' && a.enviado_por === 'usuario').length;
		if (doItem >= regras.LIMITE_ANEXOS) return res.status(422).json({ message: `O item já tem ${regras.LIMITE_ANEXOS} arquivos anexados pelo comprador.` });
		const r = regras.lerAnexo(req.body || {});
		if (r.erro) return res.status(422).json({ message: r.erro, erros: [r.erro] });
		const enviar = req.body && (req.body.enviar_fornecedor === false || req.body.enviar_fornecedor === 'N') ? 'N' : 'S';
		const [id] = await inserir(`INSERT INTO ${PRI()}.compra_sem_cadastro_anexo (ORIGEM, ORIGEM_ID, ENVIADO_POR, FORNECEDOR, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ENVIAR_FORNECEDOR, CRIADO_POR, CRIADO_EM)
			VALUES ('I', :item, 'U', 0, :nome, :tipo, :tamanho, :conteudo, :enviar, :usuario, :t)`,
		{ item: x.item.id, nome: r.anexo.nome, tipo: r.anexo.tipo, tamanho: r.anexo.tamanho, conteudo: r.anexo.conteudo, enviar, usuario: Number(req.userId) || 0, t: agora().dataHora });
		await auditoria.registrar(req, { ...LOG_ITEM, registroId: x.item.id, acao: 'A', descricao: `anexo incluído em "${x.item.descricao}" (cotação ${x.k.codigo})`.slice(0, 200),
			antes: { anexo: '' }, depois: { anexo: `${r.anexo.nome}${enviar === 'S' ? ' (vai ao fornecedor)' : ''}` } });
		res.status(201).json({ message: `Arquivo ${r.anexo.nome} anexado.`, id: Number(id) });
	} catch (erro) {
		responderErro(res, erro, 'Anexar o arquivo');
	}
}

/**
 * GET /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos/:anexo?origem=item|solicitacao|solicitacao_servico (029.01) — o
 * arquivo do item (do comprador ou de um fornecedor) ou da solicitação juntada nele.
 */
async function baixarAnexo(req, res) {
	try {
		const x = await cotacaoEItem(req, res);
		if (!x) return;
		const origem = String(req.query.origem || 'item');
		const id = regras.inteiro(req.params.anexo);
		const a = x.item.anexos.find((y) => y.id === id && y.origem === origem);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const [arq] = origem === 'solicitacao_servico'
			? await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${PRI()}.solic_servico_anexo WHERE ID = :id`, { id })
			: await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${PRI()}.compra_sem_cadastro_anexo WHERE ID = :id`, { id });
		if (!arq) return res.status(404).json({ message: 'Anexo não encontrado.' });
		enviarArquivo(res, arq, req.query.baixar);
	} catch (erro) {
		responderErro(res, erro, 'Abrir o anexo');
	}
}

function enviarArquivo(res, arq, baixar) {
	const nome = String(arq.nome || 'anexo').replace(/["\\\r\n]/g, '_');
	res.set('Content-Type', arq.tipo || 'application/octet-stream');
	res.set('Content-Disposition', `${baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
	res.set('X-Content-Type-Options', 'nosniff');
	res.send(Buffer.from(arq.conteudo || []));
}

/** DELETE /cotacoes_compra/:id/itens_sem_cadastro/:item/anexos/:anexo (029.03) — anexo do item (do comprador ou de um fornecedor). */
async function excluirAnexo(req, res) {
	try {
		const x = await cotacaoEItem(req, res, { chave: 'alterar', acao: 'excluir anexos dos itens da cotação', aberta: true });
		if (!x) return;
		const id = regras.inteiro(req.params.anexo);
		const a = x.item.anexos.find((y) => y.id === id && y.origem === 'item');
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado (os anexos da solicitação são excluídos na própria solicitação).' });
		await executar(`DELETE FROM ${PRI()}.compra_sem_cadastro_anexo WHERE ID = :id AND ORIGEM = 'I' AND ORIGEM_ID = :item`, { id, item: x.item.id });
		await auditoria.registrar(req, { ...LOG_ITEM, registroId: x.item.id, acao: 'A', descricao: `anexo excluído de "${x.item.descricao}" (cotação ${x.k.codigo})`.slice(0, 200),
			antes: { anexo: a.nome }, depois: { anexo: '' } });
		res.json({ message: `Arquivo ${a.nome} excluído.` });
	} catch (erro) {
		responderErro(res, erro, 'Excluir o anexo');
	}
}

module.exports = {
	carregarItens, paraMapa, validar, gravar, religarConvertidas, gravarOfertas, gravarVencedor, SQL_ESCOLHIDOS_ABERTOS,
	aoCancelar, aoReabrir, aoExcluir, paraDuplicar, montarSugestao, converter, bloqueioDoAlvo, enviarArquivo,
	sugestaoCadastro, cadastrar, associar, enviarAnexo, baixarAnexo, excluirAnexo, LOG_ITEM,
};
