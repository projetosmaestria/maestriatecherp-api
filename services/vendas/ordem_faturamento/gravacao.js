const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const consulta = require('./consulta');
const regras = require('./regras');

const { ErroOrdem, codigoReal } = regras;

/*
 * Gravação da Ordem de Faturamento (CadOrdemFaturPed.btnGravarClick e OrdensFatur.btnExcluirClick do desktop), numa
 * transação. Tudo o que a tela manda é conferido de novo aqui (docs/ordem_faturamento/01_levantamento.md):
 *   - empresa ativa e liberada ao usuário; transação de saída da empresa (com o filtro do tipo de faturamento); série
 *     entre as da transação; plano financeiro operacional e ativo; lote fechado; item de serviço, NBS e código de
 *     tributação existentes (o código de tributação precisa ser do item);
 *   - os pedidos (ou parcelas) escolhidos precisam estar disponíveis para o tipo de seleção NA HORA de gravar (outra
 *     pessoa pode ter posto o pedido em outra ordem): os indisponíveis voltam na mensagem e nada é gravado;
 *   - desconto da ordem só no pedido com separação "I" e até o total sem descontos; nos outros fica o desconto do pedido;
 *   - devolução (tipo 5) só com "agrupar mesmo cliente", como a grade do desktop.
 * Diferenças do desktop (correções):
 *   - alteração só da ordem em aberto (o desktop abria a faturada só para ver; a web mostra a ordem em modo leitura);
 *   - ao tirar um pedido de uma ordem em alteração, as parcelas dele ligadas a esta ordem também são soltas (o desktop
 *     soltava só o pedido); nos pedidos que continuam, as parcelas ficam como estão (o desktop ligava TODAS as parcelas do
 *     pedido ao alterar, inclusive as de outros meses de um contrato);
 *   - a ordem de recebimentos pode ser alterada (no desktop, a grade abria sem as parcelas marcadas e não deixava gravar);
 *   - a exclusão é só da ordem sem faturamentos ligados (a ordem faturada precisa ser estornada no SAX desktop antes, porque
 *     o estorno exclui as notas); os pedidos voltam a ficar livres sem mudar a situação deles (o desktop punha todos em
 *     "AI" mesmo sem nada faturado).
 * Mantidos como no desktop: a ordem nova liga só as parcelas com vencimento no mês do "vencimento dos contratos", em
 * qualquer tipo de seleção; o desconto da ordem padrão é o desconto do próprio pedido (produtos + serviços).
 */

const n = (v) => Number(v) || 0;
const pk = (v) => helper.verificarCodificarPk(n(v));
const invalido = (erros) => new ErroOrdem('invalido', erros.join(' '), { erros });

/** Plano financeiro operacional e ativo (LocalizaConta do desktop). */
async function planoValido(codigo, t) {
	if (!codigo) return false;
	const [p] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O' AND ATIVO = 'S'`, { c: codigo }, t);
	return !!p;
}

/** Confere empresa, transações, séries, planos, lote, item de serviço, NBS e tributação. Devolve { erros, avisos, serie, csm }. */
async function conferirCabecalho(d, est, t, req) {
	const erros = [];
	const avisos = [];
	const empresas = await consulta.empresas(req, t);
	if (!empresas.some((e) => e.codigo === d.empresa)) {
		return { erros: [`A empresa ${d.empresa} não está ativa ou não está liberada para você.`], avisos };
	}
	const multi = await consulta.multiFaturamento(t);
	const transacoes = await consulta.transacoesDaEmpresa(d.empresa, { recebimentos: d.recebimentos, multi }, t);

	const conferirTransacao = async (lista, dados, rotulo, obrigatoria, nomeAviso) => {
		if (!dados.transacao) {
			if (obrigatoria) erros.push(`Informe a transação${rotulo}.`);
			return null;
		}
		const tr = lista.find((x) => x.codigo === dados.transacao);
		if (!tr) {
			erros.push(`A transação ${dados.transacao}${rotulo} não é de saída desta empresa${d.recebimentos ? ' com serviços' : ''} ou está inativa.`);
			return null;
		}
		const serie = tr.series.find((s) => s.codigo === dados.serie);
		if (dados.serie && !serie) erros.push(`A série escolhida${rotulo} não é uma das séries da transação ${tr.nome}.`);
		if (obrigatoria && !dados.serie) erros.push(`Informe a série${rotulo}.`);
		if (dados.plano && !(await planoValido(dados.plano, t))) erros.push(`O plano de contas${rotulo} não existe, não é operacional ou está inativo.`);
		// Avisos do desktop ao gravar (não impedem)
		const sufixo = 'o total faturado pode ser diferente do total da ordem.';
		if (tr.fatura_servico_recebimento === 'N') avisos.push(`A transação ${nomeAviso} vai faturar pelo valor dos serviços, não pelo recebido: ${sufixo}`);
		if (tr.fatura_produto_recebimento === 'N') avisos.push(`A transação ${nomeAviso} vai faturar pelo valor dos produtos, não pelo recebido: ${sufixo}`);
		return serie || null;
	};

	const serie = await conferirTransacao(transacoes.convencional, d, '', true, 'convencional');
	if (multi) {
		await conferirTransacao(transacoes.garantia, d.garantia, ' de garantia', false, 'de garantia');
		await conferirTransacao(transacoes.cortesia, d.cortesia, ' de cortesia', false, 'de cortesia');
		await conferirTransacao(transacoes.assinatura, d.assinatura, ' de assinatura', false, 'de assinatura');
	}
	if (!(await planoValido(d.plano, t))) erros.push('O plano de contas não existe, não é operacional ou está inativo.');

	if (d.manterLote) {
		// Alteração: o lote fica como foi gravado
	} else if (d.tipo === 'lote' && d.lote) {
		const [lote] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.lotes_ped WHERE CODIGO = :c AND SITUACAO = 'FECHADO'`, { c: d.lote }, t);
		if (!lote) erros.push(`O lote ${d.lote} não existe ou não está fechado.`);
	} else if (d.tipo !== 'lote') {
		d.lote = 0;
	}

	if (serie) erros.push(...regras.validarComSerie(d, serie.tipo));
	let csm = '';
	if (d.item_servico) {
		const [item] = await b.consultar(`SELECT IFNULL(CODIGO_SERVICO_MUNICIPIO, '') csm FROM ${b.PUB()}.lista_servicos WHERE CODIGO = :c`, { c: d.item_servico }, t);
		if (!item) erros.push(`O item da lista de serviços ${d.item_servico} não existe.`);
		else csm = String(item.csm || '').trim();
	}
	if (!est.nbs) {
		d.utilizar_nbs = 'N';
		d.item_servico_nbs = 0;
		d.tributacao_municipio = 0;
	} else {
		if (d.item_servico_nbs) {
			const [nbs] = await b.consultar(`SELECT ID FROM ${b.PUB()}.lista_servicos_nbs WHERE ID = :c`, { c: d.item_servico_nbs }, t).catch(() => []);
			if (!nbs) erros.push(`O item da NBS ${d.item_servico_nbs} não existe.`);
		}
		if (d.tributacao_municipio) {
			const [trib] = await b.consultar(`SELECT ID FROM ${b.PRI()}.tributacao_municipio WHERE ID = :c AND CODIGO_SERVICO_ID = :item`,
				{ c: d.tributacao_municipio, item: d.item_servico }, t).catch(() => []);
			if (!trib) erros.push('O código de tributação do município não pertence ao item da lista de serviços escolhido.');
		}
	}
	return { erros, avisos: [...new Set(avisos)], multi, csm };
}

/**
 * Pedidos/parcelas da seleção conferidos: ao incluir, precisam estar disponíveis para o tipo; ao alterar, precisam ser
 * desta ordem. Devolve { itens: [{ codigo|parcela, desconto }], erros }.
 */
async function conferirSelecao(d, antes, req, t) {
	const erros = [];
	let disponiveis;
	if (antes) {
		disponiveis = antes.pedidos;
	} else {
		const filtros = { tipo: d.tipo, empresa: 'todas', lote: d.lote, venc_contrato: d.venc_contrato };
		disponiveis = (await consulta.pedidosDisponiveis({ ...filtros, codigos: d.pedidos.map((p) => p.codigo), parcelas: d.parcelas }, req, t)).data;
	}
	if (d.recebimentos) {
		const porParcela = new Map(disponiveis.map((p) => [p.parcela, p]));
		const fora = d.parcelas.filter((p) => !porParcela.has(p));
		if (fora.length) erros.push(`${fora.length === 1 ? 'Uma parcela escolhida não está' : `${fora.length} parcelas escolhidas não estão`} mais disponível(is) para esta ordem (já foram para outra ordem ou faturadas). Atualize a seleção.`);
		return { itens: d.parcelas.filter((p) => porParcela.has(p)).map((parcela) => ({ parcela })), erros };
	}
	const porCodigo = new Map(disponiveis.map((p) => [p.codigo, p]));
	const fora = d.pedidos.filter((p) => !porCodigo.has(p.codigo)).map((p) => p.codigo);
	if (fora.length) erros.push(`${antes ? 'Não são desta ordem' : 'Não estão mais disponíveis para esta ordem (outra ordem em aberto, faturados ou fora do tipo escolhido)'}: ${fora.slice(0, 20).join(', ')}${fora.length > 20 ? '...' : ''}.`);
	const itens = [];
	for (const p of d.pedidos) {
		const linha = porCodigo.get(p.codigo);
		if (!linha) continue;
		if (linha.devolucao && d.agrupar !== 'S') erros.push(`O pedido ${p.codigo} é uma devolução: marque "agrupar mesmo cliente" para incluí-lo.`);
		let desconto = linha.desconto;
		if (linha.desconto_editavel) {
			desconto = regras.descontoValido(p.desconto, linha.total_sem_desconto);
			if (desconto === null) erros.push(`O desconto do pedido ${p.codigo} passa do total do pedido (${linha.total_sem_desconto.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`);
		}
		itens.push({ codigo: p.codigo, desconto: desconto ?? 0 });
	}
	return { itens, erros };
}

/** Colunas gravadas no cabeçalho (o multifaturamento e a distribuição seguem o desktop). */
function colunasCabecalho(d, est, multi, csm) {
	const c = {
		FILIAL: d.empresa, TRANSACAO: d.transacao, SERIE: d.serie, VENC_CONTR: d.venc_contrato, PLANO_CONTAS: d.plano,
		LOTE_PED: d.lote, AGRUP_PED: d.agrupar, ITEM_SERVICO: d.item_servico, TIPO_UTILIZACAO: d.tipo_utilizacao,
		ORDEM_FATURAMENTO_RECEBIMENTO: d.recebimentos ? 'S' : 'N', NAO_FATURAR_FRETE: d.nao_faturar_frete,
		CONSIDERAR_FRETE_RECEBIMENTO: d.considerar_frete_recebimento, DESTINATARIO_NOTA: d.destinatario,
	};
	if (est.nbs) {
		Object.assign(c, {
			UTILIZAR_NBS_INFORMADO: d.utilizar_nbs, ITEM_SERVICO_NBS: d.item_servico_nbs,
			CODIGO_SERVICO_MUNICIPIO: csm, TRIBUTACAO_MUNICIPIO_ID: d.tributacao_municipio,
		});
	}
	if (multi) {
		const nulo = (v) => (v ? v : null);
		Object.assign(c, {
			MULTI_FATURAMENTO: 'S',
			TRANSGAR: nulo(d.garantia.transacao), SERIEGAR: nulo(d.garantia.serie), PLANCONTASGAR: nulo(d.garantia.plano),
			TRANSCOR: nulo(d.cortesia.transacao), SERIECOR: nulo(d.cortesia.serie), PLANCONTASCOR: nulo(d.cortesia.plano),
			TRANSACAO_ASSINATURA: nulo(d.assinatura.transacao), SERIE_ASSINATURA: nulo(d.assinatura.serie),
			PLANO_CONTAS_ASSINATURA: nulo(d.assinatura.plano),
		});
	}
	return c;
}

/** Código do serviço no município vindo da planilha de serviços importada para o pedido (como o desktop). */
async function csmDaPlanilha(pedido, est, t) {
	if (!est.planilha) return null;
	const [l] = await b.consultar(`SELECT CODIGO_SERVICO_MUNICIPIO csm FROM ${b.PRI()}.importacao_planilha_servicos_itens
		WHERE ID_PEDIDO = :p GROUP BY ID_PEDIDO, CODIGO_SERVICO_MUNICIPIO LIMIT 1`, { p: pedido }, t);
	return l ? String(l.csm ?? '') : null;
}

async function ligarPedidos(codigo, d, itens, antes, est, t) {
	if (d.recebimentos) {
		const novas = itens.map((i) => i.parcela);
		if (antes) {
			const tirar = antes.pedidos.map((p) => p.parcela).filter((p) => !novas.includes(p));
			if (tirar.length) await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = 0 WHERE CODIGO IN (:tirar) AND ORDEM_FATUR = :codigo`, { tirar, codigo }, t);
		}
		if (novas.length) await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = :codigo WHERE CODIGO IN (:novas)`, { novas, codigo }, t);
		return;
	}
	const codigos = itens.map((i) => i.codigo);
	if (antes) {
		const tirar = antes.pedidos.map((p) => p.codigo).filter((p) => !codigos.includes(p));
		if (tirar.length) {
			await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ORDEM_FATUR = 0, DESC_ORDEM = 0 WHERE CODIGO IN (:tirar) AND ORDEM_FATUR = :codigo`, { tirar, codigo }, t);
			await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = 0 WHERE ORCAMENTO IN (:tirar) AND ORDEM_FATUR = :codigo AND FATURADO = 'N'`, { tirar, codigo }, t);
		}
	}
	const mes = regras.mesDaCompetencia(d.venc_contrato);
	for (const item of itens) {
		const csm = await csmDaPlanilha(item.codigo, est, t);
		await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ORDEM_FATUR = :codigo, DESC_ORDEM = :desconto${csm !== null ? ', CODIGO_SERVICO_MUNICIPIO = :csm' : ''}
			WHERE CODIGO = :pedido`, { codigo, desconto: item.desconto, csm, pedido: item.codigo }, t);
		if (!antes) {
			await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = :codigo
				WHERE ORCAMENTO = :pedido AND VENCIMENTO BETWEEN :inicio AND :fim`, { codigo, pedido: item.codigo, inicio: mes.inicio, fim: mes.fim }, t);
		}
	}
}

/**
 * Inclui (id vazio) ou altera a ordem com os pedidos/parcelas. Devolve { antes, depois, avisos } (antes = null ao incluir).
 * `req` dá as empresas liberadas ao usuário.
 */
async function salvar(id, corpo, req = null, transaction = null) {
	const est = await consulta.estrutura(transaction);
	return b.emTransacao(transaction, async (t) => {
		let codigo = id ? codigoReal(id) : 0;
		let antes = null;
		let d;
		if (id) {
			const [trava] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.ordens_fatur WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, t);
			if (!trava) throw new ErroOrdem('nao_encontrado', `Ordem de faturamento ${id} não encontrada.`);
			antes = await consulta.lerOuFalhar(codigo, req, t);
			if (antes.situacao !== 'A') {
				throw new ErroOrdem('situacao', `A ordem ${antes.codigo} está ${antes.situacao_nome.toLowerCase()} e não pode ser alterada.`);
			}
			// Como o desktop: na alteração o tipo da ordem (de recebimentos ou de pedidos), o lote e o vencimento dos contratos
			// ficam como estão; a seleção só mostra os pedidos desta ordem
			d = regras.normalizar({ ...corpo, tipo: antes.recebimentos ? 'recebimentos' : 'todos', venc_contrato: antes.venc_contrato || corpo.venc_contrato });
			d.lote = antes.lote;
			d.manterLote = true;
		} else {
			d = regras.normalizar(corpo);
		}
		const erros = regras.validar(d);
		if (erros.length) throw invalido(erros);

		// Trava os pedidos/parcelas escolhidos antes de conferir a disponibilidade
		if (d.recebimentos) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.par_orca WHERE CODIGO IN (:p) FOR UPDATE`, { p: d.parcelas }, t);
		else await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_orca WHERE CODIGO IN (:p) FOR UPDATE`, { p: d.pedidos.map((x) => x.codigo) }, t);

		const cabecalho = await conferirCabecalho(d, est, t, req);
		const selecao = await conferirSelecao(d, antes, req, t);
		const problemas = [...cabecalho.erros, ...selecao.erros];
		if (problemas.length) throw invalido(problemas);

		const colunas = colunasCabecalho(d, est, cabecalho.multi, cabecalho.csm);
		if (codigo) {
			await b.executar(`UPDATE ${b.PRI()}.ordens_fatur SET ${Object.keys(colunas).map((c) => `${c} = :${c}`).join(', ')}
				WHERE CODIGO = :codigoOrdem`, { ...colunas, codigoOrdem: codigo }, t);
		} else {
			const agora = b.agora();
			const novos = { ...colunas, DATA_CADASTRO: agora.data, HORA_CADASTRO: agora.hora, SITUACAO: 'A' };
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.ordens_fatur (${Object.keys(novos).join(', ')})
				VALUES (${Object.keys(novos).map((c) => `:${c}`).join(', ')})`, novos, t);
		}
		await ligarPedidos(codigo, d, selecao.itens, antes, est, t);
		const depois = await consulta.lerOuFalhar(codigo, req, t);
		return { antes, depois, avisos: cabecalho.avisos };
	});
}

/**
 * Exclui a ordem sem faturamentos ligados (em aberto, ou cancelada/faturada sem notas), soltando os pedidos e as
 * parcelas. Devolve a ordem excluída (para o log).
 */
async function excluir(id, req = null, transaction = null) {
	await consulta.estrutura(transaction);
	const codigo = codigoReal(id);
	if (!codigo) throw new ErroOrdem('invalido', 'Informe a ordem de faturamento a excluir.');
	return b.emTransacao(transaction, async (t) => {
		const [trava] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.ordens_fatur WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, t);
		if (!trava) throw new ErroOrdem('nao_encontrado', `Ordem de faturamento ${pk(codigo)} não encontrada.`);
		const ordem = await consulta.lerOuFalhar(codigo, req, t);
		if (ordem.faturamentos.length) {
			const qtd = ordem.faturamentos.length;
			throw new ErroOrdem('em_uso', `A ordem ${ordem.codigo} tem ${qtd} faturamento${qtd === 1 ? '' : 's'} ligado${qtd === 1 ? '' : 's'} (${ordem.faturamentos.slice(0, 5).map((f) => f.nota).join(', ')}${qtd > 5 ? '...' : ''}). Estorne a ordem no MaestriaTech desktop (ele exclui as notas) e depois exclua.`, { faturamentos: ordem.faturamentos });
		}
		await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ORDEM_FATUR = 0, DESC_ORDEM = 0, FATUR_ORDEM = 0 WHERE ORDEM_FATUR = :codigo`, { codigo }, t);
		await b.executar(`UPDATE ${b.PRI()}.par_orca SET ORDEM_FATUR = 0 WHERE ORDEM_FATUR = :codigo`, { codigo }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.ordens_fatur WHERE CODIGO = :codigo`, { codigo }, t);
		return ordem;
	});
}

module.exports = { planoValido, conferirCabecalho, conferirSelecao, colunasCabecalho, ligarPedidos, salvar, excluir };
