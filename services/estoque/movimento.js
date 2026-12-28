const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const contexto = require('../../utils/contexto_requisicao');
const integracoes = require('./integracoes');
const unidades = require('./unidades');
const lotesServico = require('./lotes');
const { ErroEstoque } = require('./erro');

/*
 * ROTINA ÚNICA DE ESTOQUE (ver "Estoque: gravação só pela rotina única" no CLAUDE.md da API).
 *
 * Toda alteração de saldo em prod_setor (ESTOQUE), lote_serie_setor e todo INSERT/DELETE em mvto_produtos passam por
 * aqui. Nenhum outro arquivo grava estoque.
 *
 *   await movimentar(mov, opcoes)           grava o movimento (mvto_produtos) e aplica a quantidade no setor
 *                                           (mov.colunas: colunas extras do INSERT; mov.colunasSeExistirem: só as que o banco tem)
 *   await movimentarVarios([mov...], opcoes)  vários movimentos, travando as linhas em ordem fixa (produto, setor)
 *   await estornar(codigoMvto, opcoes)      devolve ao setor o que o movimento aplicou e APAGA o movimento
 *   await estornarVarios([codigo...], opcoes)
 *   await definirSaldo({ produto, setor, saldo, tipo, chave, item, ... }, opcoes)  acerto/balanço: grava a diferença
 *   await converterUnidade({ produto, idUnidade, fatorNovo, fatorAntigo }, opcoes)  troca da unidade de entrada
 *   await criarLinhasSetores(produto, opcoes)  linhas zeradas de prod_setor nos setores ativos (produto novo)
 *   await reservarLotesMovint({ codigo, origem, itens }, opcoes)  lotes escolhidos da requisição/transferência
 *                                           (lotes_series_movint, aplicados pelo desktop ao efetuar; não mexe em saldo)
 *   await apagarLotesMovint(codigo, opcoes)
 *   await apagarReservaLotesOrca({ orcamento | producao }, opcoes)   separação de lotes do pedido/OP (lotes_series_orca)
 *   await reservarLotesOrca({ orcamento, setor, itens }, opcoes)   lotes da separação do pedido de venda (lotes_series_orca)
 *   await reservarLotesProducao({ producao, itens }, opcoes)   separação de estoque da OP aberta (lotes_series_orca com
 *                                           LIG_ID_PRODUCAO; reserva os lotes, não mexe em saldo)
 *   await lotesPedidoCompra({ ordem, acao }, opcoes)   lotes do pedido de compra ao baixar/alterar/reabrir
 *   await concluirLotesMontagem({ lote, componentes, acabados }, opcoes)   lotes do lote de montagem finalizado
 *   await apagarLotesMontagem({ lote, item? }, opcoes)   lotes/séries do lote de montagem excluído (sem produção)
 *   await gravarLotesEmpenho({ producao, item, lotes }, opcoes)   lotes do ajuste de empenho da OP (lotes_series_empenho;
 *                                           sem lotes, apaga os do item; não mexe em saldo)
 *   await estornarLotesMontagem({ lote, componentes, acabados }, opcoes)   desfaz o que concluirLotesMontagem somou
 *                                           (estorno da montagem de um item, services/estoque/montagem.js)
 *   await travarLinhas([{ produto, setor }], opcoes)   trava as linhas de prod_setor em ordem fixa (para escolher lotes ou
 *                                           conferir saldo antes de gravar, na mesma transação)
 *   await saldoParaSaida({ produto, setor, fatorQtde }, opcoes)   saldo do setor na unidade do movimento (linha travada) e
 *                                           se a empresa do setor permite estoque negativo (só leitura)
 *   await expedirSeparadoFaturamentos / devolverExpedidoItemFaturamento   quantidades expedidas das notas da expedição
 *   await expedirItemFaturamento({ codigoMvto, setor, expedicao })   entrega da expedição: linha TIPO E e saída do setor
 *   await estornarExpedicaoItem({ codigoMvto, setorDesktop, expedicao })   volta a aguardar: devolve e apaga a linha TIPO E
 *   await gravarDiferencasInventario({ inventario, data, linhas })   diferenças do bloco K280 do inventário (linhas TIPO I,
 *                                           Contábil > Inventários; não mexem em saldo)
 *   await apagarDiferencasInventario({ inventario })   apaga as linhas TIPO I do inventário (exclusão do inventário)
 *   await gravarCorrecaoInventario({ codigo?, inventario, produto, entSai, quantidade, data, unidade, ... })
 *                                           lançamento manual TIPO I (Contábil > Correção inventário SPED; não mexe em saldo)
 *   await apagarCorrecoesInventario({ codigos })   exclui lançamentos TIPO I pelo CODIGO
 *   await gravarMovimentoCorretor({ corretor, item, produto, setor, entSai, quantidade, ... })   corretor de estoque
 *                                           "estoque atual": linha TIPO C sem alterar o saldo do setor
 *   await corrigirSaldoCorretor({ corretor, produto, setor, saldo })   corretor "movimentação"/"balanço": saldo do setor
 *                                           corrigido sem gravar movimento (só log de estoque e aviso às integrações)
 *
 * mov = {
 *   tipo: 'F' | 'P' | 'PU' | 'A' | ...     (mvto_produtos.TIPO)
 *   entSai: 'E' | 'S' | 'X'                 ('X' grava só o movimento, sem mexer no saldo)
 *   produto, setor                          (setor 0/nulo é recusado com 422 em E/S)
 *   quantidade                              na unidade do movimento (> 0)
 *   fatorQtde, fatorVal, unidade, itemUnid  unidade do movimento (fator 0/nulo vale 1); mvto.QUANTIDADE = quantidade × fatorQtde
 *                                           (unidade base, ver services/estoque/unidades.js)
 *   casasQtde                               casas decimais de mvto.QUANTIDADE (DEC_QTDE da transação/empresa,
 *                                           unidades.casasQuantidade); sem ela, 7
 *   chave, item, dia, hora, valor, custoMedio, ultCusto, complemento, movSaldo
 *   colunas: { CFOP: '1.102', TOTAL: 10, LOTE_MONTAGEM_ID: 3, ... }   outras colunas de mvto_produtos
 *   lotes: [{ loteSerie | lote, serie, validade, fabricacao, quantidade, producaoId }]
 *                                           lotes/séries (lotes_series + mvto_lotes_series + lote_serie_setor), validados
 *                                           e resolvidos por services/estoque/lotes.js: obrigatório (array) em E/S de
 *                                           produto que controla lote; ausente nesse caso = 422 "faça pelo SAX desktop"
 *   fornecedor                              fornecedor gravado no lote novo (entrada)
 *   documento: { tipo, chave, item }        origem para o log (senão opcoes.documento)
 * }
 * opcoes = {
 *   transaction (obrigatória; pode ser de qualquer banco da empresa — as tabelas vão com o nome completo),
 *   req (usuário, origem e IP do log), origem ('WEB' | 'APP' | 'API'), documento, observacao,
 *   filial (empresa cujo parâmetro de saldo negativo vale; senão a empresa do setor),
 *   liberarNegativo: ['053.07']   permissões de usuário que liberam a saída com saldo insuficiente
 * }
 *
 * Regras:
 *   - transação obrigatória; a linha de prod_setor é travada (SELECT ... FOR UPDATE) antes de ler o saldo, em ordem
 *     fixa (produto, setor) quando há várias; linha ausente é criada (INSERT ... ON DUPLICATE KEY UPDATE) com a
 *     unidade padrão de entrada do produto (ID_UNID_PROD/FATOR_QTDE), como o cadastro de produtos do desktop;
 *   - conversão da quantidade pelo fator: quantidadeNoSetor(), a mesma fórmula do AjustEstSetor do desktop
 *     (inclusive ESTORNO_FATURAMENTO e a regra de 12/12/2025);
 *   - estoque segue só a transação/ENT_SAI (cad_prod.MOV_SALDO não condiciona estoque);
 *   - saída que deixaria o setor negativo é recusada (422) quando a empresa não permite estoque negativo
 *     (empresas.ESTOQUE_ZERADO = 'N', "Estoque negativo > Permitir?" do desktop), salvo permissão em liberarNegativo;
 *     o estorno não é bloqueado (desfaz um movimento, como o desktop);
 *   - todo movimento grava o log próprio (${prefixo}_xlog.log_estoque, scripts_banco/script_log_estoque.sql), na mesma
 *     transação: sem a tabela, nada é gravado;
 *   - depois do commit, enfileira as integrações que a empresa usa (services/estoque/integracoes.js).
 */

// ErroEstoque fica em ./erro.js (compartilhado com ./lotes.js) e continua exportado por este módulo

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const igual = (a, b) => Math.abs(numero(a) - numero(b)) < 0.0000001;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const ESTORNO_FATURAMENTO = 'ESTORNO_FATURAMENTO';

/**
 * Quantidade a aplicar no saldo do setor, pela fórmula de AjustEstSetor (_Shared/FuncoesProdutos.pas) do desktop.
 *   quantidade, fatorMovimento: quantidade e fator da unidade do movimento (fator 0/nulo vale 1);
 *   linha: { existe, fatorUnidade (unid_prod.FATOR_QTDE da unidade ligada ao setor), padrEnt, padrSai } — fator 0 vale 1.
 * Devolve sempre positivo (o sinal vem de entSai).
 *   fatores iguais (ou linha nova)        → quantidade (regra de 12/12/2025: não divide mais pelo fator)
 *   fator do setor ≠ 1                    → quantidade / fator do setor
 *   fator do setor 1, unidade do setor só de entrada:
 *       fator do movimento < 1 ou saída   → quantidade × fator do movimento
 *       entrada                           → quantidade / fator do movimento (ESTORNO_FATURAMENTO: quantidade)
 *   fator do setor 1, outra unidade       → quantidade
 */
function quantidadeNoSetor({ quantidade, fatorMovimento, entSai, tipoMovimento = '', linha = {} }) {
	const q = numero(quantidade);
	const fm = numero(fatorMovimento) || 1;
	const fs = numero(linha.fatorUnidade) || 1;
	if (!linha.existe || igual(fm, fs)) return arred(q);
	if (!igual(fs, 1)) return arred(q / fs);
	if (linha.padrSai === 'N' && linha.padrEnt === 'S') {
		if (fm < 1 || entSai === 'S') return arred(q * fm);
		return arred(tipoMovimento === ESTORNO_FATURAMENTO ? q : q / fm);
	}
	return arred(q);
}

/** Lotes/séries: fórmula do desktop (fator do movimento ≠ fator do setor divide pelo fator do setor, ou pelo do movimento quando o do setor é 1). */
function quantidadeLoteNoSetor({ quantidade, fatorMovimento, linha = {} }) {
	const q = numero(quantidade);
	const fm = numero(fatorMovimento) || 1;
	const fs = numero(linha.fatorUnidade) || 1;
	if (igual(fm, fs)) return arred(q);
	return arred(igual(fs, 1) ? q / fm : q / fs);
}

/**
 * Regra que o encerramento do PPCP do SAX Web usou até 31/10/2026 (u_dm_ordem_producao). Só serve para desfazer
 * movimentos P/PU gravados com ela (sem linha no log próprio); movimento novo usa quantidadeNoSetor().
 */
function diferencaSetorPpcpLegado({ entrada, quantidade, fatorMovimento, fatorSetor, fatorEntrada }) {
	const fs = numero(fatorSetor) || 1;
	const fm = numero(fatorMovimento) || 1;
	let base;
	if (entrada) base = fm === fs ? quantidade : quantidade * fs;
	else if (fm === fs) base = quantidade;
	else if (numero(fatorEntrada) > 1 && fs > 1 && numero(fatorEntrada) === fs) base = quantidade / fs;
	else base = quantidade * fs;
	return arred(entrada ? base : -base);
}

/* ------------------------------------------------------------------ contexto da transação */

function ambiente(opcoes = {}) {
	const transaction = opcoes.transaction;
	if (!transaction || !transaction.sequelize) throw new Error('A rotina de estoque exige uma transação (opcoes.transaction).');
	const seq = transaction.sequelize;
	const prefixo = bancoEmpresa.prefixo();
	const amb = {
		transaction, seq, prefixo,
		PRI: `${prefixo}_principal`, PUB: `${prefixo}_publico`, XLOG: `${prefixo}_xlog`, PROD: `${prefixo}_producao`,
		q: (sql, replacements = {}) => seq.query(sql, { replacements, type: QueryTypes.SELECT, transaction }),
		exec: (sql, replacements = {}) => seq.query(sql, { replacements, transaction }),
		inserir: async (sql, replacements = {}) => {
			const [id] = await seq.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
			return id;
		},
	};
	if (!transaction.__estoque) transaction.__estoque = { avisos: new Map(), parametros: new Map(), usuario: null };
	amb.estado = transaction.__estoque;
	return amb;
}

function agoraLocal() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { dia: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

async function usuarioDoLog(amb, opcoes) {
	if (amb.estado.usuario) return amb.estado.usuario;
	const req = opcoes.req;
	const ctx = contexto.atual() || {};
	const id = parseInt((req && req.userId) || ctx.userId, 10) || 0;
	let apelido = '';
	if (id) {
		const [u] = await amb.q(`SELECT APELIDO FROM ${amb.PUB}.cad_vend WHERE CODIGO = :id`, { id }).catch(() => []);
		apelido = u ? String(u.APELIDO || '').trim().slice(0, 20) : '';
	}
	let ip = null;
	if (req && req.headers) {
		const encaminhado = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
		ip = (encaminhado || req.ip || (req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '').slice(0, 45) || null;
	}
	const origem = opcoes.origem || (req ? (String(req.origemAuditoria || '').toUpperCase() === 'APP' ? 'APP' : 'WEB') : 'API');
	amb.estado.usuario = { id, apelido, ip, origem: String(origem).slice(0, 10) };
	return amb.estado.usuario;
}

/** A rotina exige o log próprio: sem a tabela, recusa antes de gravar qualquer coisa (503). */
async function exigirLog(amb) {
	if (amb.estado.logOk) return;
	try {
		await amb.q(`SELECT 1 FROM ${amb.XLOG}.log_estoque LIMIT 0`);
	} catch (erro) {
		const codigo = erro && (erro.parent || erro.original || erro).code;
		if (codigo === 'ER_NO_SUCH_TABLE') throw new ErroEstoque(503, 'A gravação de estoque está indisponível: falta criar a tabela do log de estoque (scripts_banco/script_log_estoque.sql). Avise o suporte. Nada foi gravado.');
		throw erro;
	}
	amb.estado.logOk = true;
}

async function registrarLog(amb, opcoes, dados) {
	const u = await usuarioDoLog(amb, opcoes);
	const agora = agoraLocal();
	const doc = dados.documento || opcoes.documento || {};
	try {
		await amb.exec(`INSERT INTO ${amb.XLOG}.log_estoque (DATA_HORA, USUARIO_ID, APELIDO, ORIGEM, IP, OPERACAO, DOC_TIPO, DOC_CHAVE, DOC_ITEM,
				MVTO_CODIGO, MVTO_TIPO, ENT_SAI, PRODUTO, SETOR, REFERENCIA, QUANTIDADE, FATOR_QTDE, QUANTIDADE_SETOR, SALDO_ANTES, SALDO_DEPOIS, LOTES, OBSERVACAO)
			VALUES (:dataHora, :usuario, :apelido, :origem, :ip, :operacao, :docTipo, :docChave, :docItem,
				:mvto, :mvtoTipo, :entSai, :produto, :setor, 0, :quantidade, :fator, :qtdSetor, :antes, :depois, :lotes, :obs)`, {
			dataHora: `${agora.dia} ${agora.hora}`, usuario: u.id, apelido: u.apelido, origem: u.origem, ip: u.ip,
			operacao: dados.operacao, docTipo: String(doc.tipo || '').slice(0, 30), docChave: String(doc.chave ?? '').slice(0, 50), docItem: numero(doc.item),
			mvto: dados.mvto || null, mvtoTipo: String(dados.tipo || '').slice(0, 6), entSai: dados.entSai || '', produto: numero(dados.produto), setor: numero(dados.setor),
			quantidade: arred(dados.quantidade), fator: arred(dados.fator || 1), qtdSetor: arred(dados.qtdSetor), antes: arred(dados.antes), depois: arred(dados.depois),
			lotes: dados.lotes && dados.lotes.length ? JSON.stringify(dados.lotes) : null,
			obs: String(dados.observacao || opcoes.observacao || '').slice(0, 255),
		});
	} catch (erro) {
		const codigo = erro && (erro.parent || erro.original || erro).code;
		if (codigo === 'ER_NO_SUCH_TABLE') throw new ErroEstoque(503, 'A gravação de estoque está indisponível: falta criar a tabela do log de estoque (scripts_banco/script_log_estoque.sql). Avise o suporte. Nada foi gravado.');
		throw erro;
	}
}

/** Agenda o aviso às integrações para depois do commit (uma vez por produto/setor na transação). */
function agendarAviso(amb, produto, setor, ps) {
	const chave = `${produto}:${setor}`;
	const primeira = amb.estado.avisos.size === 0;
	amb.estado.avisos.set(chave, { produto, setor, ps });
	if (primeira && typeof amb.transaction.afterCommit === 'function') {
		const { seq, prefixo, estado } = amb;
		amb.transaction.afterCommit(() => integracoes.avisar(seq, prefixo, [...estado.avisos.values()])
			.catch((erro) => console.error('[estoque] aviso às integrações:', erro.message)));
	}
}

/* ------------------------------------------------------------------ linha do setor */

async function lerUnidade(amb, idUnidade) {
	if (!numero(idUnidade)) return null;
	const [u] = await amb.q(`SELECT CODIGO, FATOR_QTDE, PADR_ENT, PADR_SAI FROM ${amb.PUB}.unid_prod WHERE CODIGO = :id`, { id: idUnidade });
	return u || null;
}

/** Trava (FOR UPDATE) a linha de prod_setor, criando-a zerada com a unidade de entrada do produto quando falta. */
async function travarLinha(amb, produto, setor) {
	const sql = `SELECT CODIGO, ESTOQUE, ID_UNID_PROD, FATOR_QTDE FROM ${amb.PRI}.prod_setor
		WHERE PRODUTO = :produto AND SETOR = :setor AND LIG_COD_REFERENCIA = 0 FOR UPDATE`;
	let [linha] = await amb.q(sql, { produto, setor });
	let criada = false;
	if (!linha) {
		const [s] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.setores WHERE CODIGO = :setor`, { setor });
		if (!s) throw new ErroEstoque(422, `O setor de estoque ${setor} não existe.`, [{ produto, setor, motivo: 'setor inexistente' }]);
		const [p] = await amb.q(`SELECT CODIGO FROM ${amb.PUB}.cad_prod WHERE CODIGO = :produto`, { produto });
		if (!p) throw new ErroEstoque(422, `O produto ${produto} não existe.`, [{ produto, setor, motivo: 'produto inexistente' }]);
		const [ent] = await amb.q(`SELECT CODIGO, FATOR_QTDE FROM ${amb.PUB}.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S' ORDER BY ITEM LIMIT 1`, { produto });
		await amb.exec(`INSERT INTO ${amb.PRI}.prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, LOCAL_PRODUTO, ID_UNID_PROD, FATOR_QTDE)
			VALUES (:setor, :produto, 0, 0, '', :unid, :fator) ON DUPLICATE KEY UPDATE CODIGO = CODIGO`,
		{ setor, produto, unid: ent ? ent.CODIGO : null, fator: ent ? numero(ent.FATOR_QTDE) || 1 : 1 });
		[linha] = await amb.q(sql, { produto, setor });
		criada = true;
	}
	const unidade = await lerUnidade(amb, linha.ID_UNID_PROD);
	return {
		codigo: numero(linha.CODIGO), estoque: numero(linha.ESTOQUE), criada,
		calc: { existe: true, fatorUnidade: unidade ? numero(unidade.FATOR_QTDE) : 0, padrEnt: unidade ? unidade.PADR_ENT : null, padrSai: unidade ? unidade.PADR_SAI : null },
		fatorLinha: numero(linha.FATOR_QTDE),
	};
}

async function aplicarNoSetor(amb, linha, diferenca) {
	await amb.exec(`UPDATE ${amb.PRI}.prod_setor SET ESTOQUE = ESTOQUE + :diferenca WHERE CODIGO = :codigo`, { diferenca: arred(diferenca), codigo: linha.codigo });
	linha.estoque = arred(linha.estoque + diferenca);
}

async function aplicarLotes(amb, { produto, setor, linha, lotes, fatorMovimento, sinal, chave, item, tipo, entSai, gravarMovimento, idUnidade, parcial = 0 }) {
	const resumo = [];
	for (const l of lotes || []) {
		const loteSerie = numero(l.loteSerie || l.lote_serie);
		if (!loteSerie) continue;
		const qSetor = l.quantidadeSetor !== undefined ? numero(l.quantidadeSetor) : quantidadeLoteNoSetor({ quantidade: l.quantidade, fatorMovimento, linha: linha.calc });
		const diferenca = arred(sinal * qSetor);
		const [ls] = await amb.q(`SELECT CODIGO FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE = :lote FOR UPDATE`, { setor, lote: loteSerie });
		if (ls) {
			await amb.exec(`UPDATE ${amb.PRI}.lote_serie_setor SET ESTOQUE = ESTOQUE + :diferenca WHERE CODIGO = :codigo`, { diferenca, codigo: ls.CODIGO });
		} else {
			await amb.exec(`INSERT INTO ${amb.PRI}.lote_serie_setor (SETOR, PRODUTO, LOTE_SERIE, ID_UNID_PROD, ESTOQUE, PRODUCAO_ID)
				VALUES (:setor, :produto, :lote, :unid, :diferenca, :producao)`, { setor, produto, lote: loteSerie, unid: numero(idUnidade), diferenca, producao: numero(l.producaoId) || null });
		}
		if (gravarMovimento) {
			await amb.exec(`INSERT INTO ${amb.PRI}.mvto_lotes_series (CHAVE_MVTO, ITEM, TIPO, LOTE_SERIE, QUANTIDADE, SETOR, ENT_SAI, PRODUCAO_ID${parcial ? ', ENCERRAMENTO_PARCIAL_ID' : ''})
				VALUES (:chave, :item, :tipo, :lote, :quantidade, :setor, :entSai, :producao${parcial ? ', :parcial' : ''})`,
			{ chave, item, tipo, lote: loteSerie, quantidade: arred(l.quantidade), setor, entSai, producao: numero(l.producaoId) || null, ...(parcial ? { parcial } : {}) });
		}
		resumo.push({ lote_serie: loteSerie, quantidade: arred(l.quantidade), quantidade_setor: diferenca, ...(l.lote || l.serie ? { lote: l.lote || '', serie: l.serie || '' } : {}) });
	}
	return resumo;
}

/* ------------------------------------------------------------------ saldo negativo */

async function permiteNegativo(amb, setor, filial) {
	const chave = `f${numero(filial)}:s${setor}`;
	if (amb.estado.parametros.has(chave)) return amb.estado.parametros.get(chave);
	let empresa = numero(filial);
	if (!empresa) {
		const [s] = await amb.q(`SELECT FILIAL FROM ${amb.PRI}.setores WHERE CODIGO = :setor`, { setor });
		empresa = numero(s && s.FILIAL);
	}
	let linha = null;
	if (empresa) [linha] = await amb.q(`SELECT FILIAL, ESTOQUE_ZERADO FROM ${amb.PRI}.empresas WHERE FILIAL = :empresa`, { empresa });
	if (!linha) {
		const login = await require('../../utils/parametros_cliente').empresaDoLogin().catch(() => null);
		if (login) linha = { FILIAL: login.filial, ESTOQUE_ZERADO: login.ESTOQUE_ZERADO };
	}
	// Desktop: só 'N' bloqueia (nulo ou 'S' permite)
	const resultado = { permite: !linha || String(linha.ESTOQUE_ZERADO || '').toUpperCase() !== 'N', filial: linha ? numero(linha.FILIAL) : 0 };
	amb.estado.parametros.set(chave, resultado);
	return resultado;
}

async function conferirNegativo(amb, opcoes, { produto, setor, linha, diferenca, filial }) {
	if (diferenca >= 0) return;
	const saldoDepois = arred(linha.estoque + diferenca);
	if (saldoDepois >= 0) return;
	const regra = await permiteNegativo(amb, setor, filial);
	if (regra.permite) return;
	const req = opcoes.req;
	const userId = (req && req.userId) || (contexto.atual() || {}).userId;
	for (const codigo of opcoes.liberarNegativo || []) {
		if (userId && await helper.verificarPermissao(codigo, userId)) return;
	}
	const [p] = await amb.q(`SELECT DESCRICAO FROM ${amb.PUB}.cad_prod WHERE CODIGO = :produto`, { produto });
	const [s] = await amb.q(`SELECT NOME FROM ${amb.PRI}.setores WHERE CODIGO = :setor`, { setor });
	const nomeProduto = p ? `${produto} - ${String(p.DESCRICAO || '').trim()}` : String(produto);
	const nomeSetor = s ? `${setor} - ${String(s.NOME || '').trim()}` : String(setor);
	throw new ErroEstoque(422,
		`Estoque insuficiente: o produto ${nomeProduto} tem saldo ${qtd(linha.estoque)} no setor ${nomeSetor} e a saída de ${qtd(-diferenca)} deixaria o saldo negativo (${qtd(saldoDepois)}). A empresa não permite estoque negativo (Empresas > Parâmetros da empresa > Regras das telas > Estoque).`,
		[{ produto, descricao: p ? String(p.DESCRICAO || '').trim() : '', setor, setor_nome: s ? String(s.NOME || '').trim() : '', saldo: arred(linha.estoque), quantidade: arred(-diferenca), saldo_depois: saldoDepois }]);
}

/* ------------------------------------------------------------------ movimentar */

function validar(mov) {
	const entSai = String(mov.entSai || '').toUpperCase();
	const problemas = [];
	if (!['E', 'S', 'X'].includes(entSai)) problemas.push(`Movimento de estoque com entrada/saída inválida (${mov.entSai}).`);
	if (!(numero(mov.produto) > 0)) problemas.push('Movimento de estoque sem produto.');
	if (entSai !== 'X' && !(numero(mov.setor) > 0)) problemas.push(`Movimento de estoque sem setor (produto ${mov.produto}): informe o setor de estoque.`);
	const q = Number(mov.quantidade);
	if (!Number.isFinite(q) || q < 0 || (entSai !== 'X' && q === 0)) problemas.push(`Quantidade inválida no movimento do produto ${mov.produto} (${mov.quantidade}).`);
	if (!mov.tipo) problemas.push('Movimento de estoque sem tipo.');
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((p) => ({ produto: numero(mov.produto), setor: numero(mov.setor), motivo: p })));
	return entSai;
}

// Colunas de mvto_produtos neste banco (nem todo cliente tem todas), lidas uma vez por empresa
const cacheColunasInsertMvto = bancoEmpresa.porEmpresa(() => ({ lista: null }));
async function colunasDoMvto(amb) {
	const c = cacheColunasInsertMvto();
	if (!c.lista) c.lista = new Set((await amb.q(`SHOW COLUMNS FROM ${amb.PRI}.mvto_produtos`)).map((x) => x.Field));
	return c.lista;
}

async function gravarMvto(amb, mov, entSai, fatorQtde) {
	const agora = agoraLocal();
	const base = {
		CHAVE_MVTO: numero(mov.chave), ITEM: numero(mov.item), TIPO: mov.tipo, ENT_SAI: entSai, MOV_SALDO: mov.movSaldo === 'S' ? 'S' : 'N',
		PRODUTO: numero(mov.produto), GRADE: 0, UNIDADE: String(mov.unidade || 'UND').slice(0, 6), ITEM_UNID: numero(mov.itemUnid),
		// Unidade base, como o desktop (NF.pas): RoundDec(quantidade × fator, DEC_QTDE)
		FATOR_VAL: numero(mov.fatorVal) || 1, FATOR_QTDE: fatorQtde,
		QUANTIDADE: unidades.quantidadeBase(mov.quantidade, fatorQtde, mov.casasQtde === undefined || mov.casasQtde === null ? 7 : mov.casasQtde),
		VALOR_UNITARIO: arred(mov.valor, 7), CUSTO_MEDIO: arred(mov.custoMedio, 7), ULT_CUSTO: arred(mov.ultCusto, 7),
		DATA_MVTO: mov.dia || agora.dia, HORA_MVTO: mov.hora || agora.hora, SETOR: numero(mov.setor), COMPLEMENTO: mov.complemento || '', CANCELADA: 'N',
	};
	for (const [coluna, valor] of Object.entries(mov.colunas || {})) {
		if (!/^[A-Z][A-Z0-9_]*$/.test(coluna)) throw new Error(`Coluna inválida para mvto_produtos: ${coluna}`);
		base[coluna] = valor;
	}
	// Colunas que nem todo banco tem (ex.: CODIGO_DRAWBACK, ID_MOEDA): gravadas só se existirem; undefined fica de fora
	const opcionais = Object.entries(mov.colunasSeExistirem || {}).filter(([, valor]) => valor !== undefined);
	if (opcionais.length) {
		for (const [coluna] of opcionais) if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(coluna)) throw new Error(`Coluna inválida para mvto_produtos: ${coluna}`);
		const existentes = await colunasDoMvto(amb);
		for (const [coluna, valor] of opcionais) if (existentes.has(coluna)) base[coluna] = valor;
	}
	const colunas = Object.keys(base);
	return amb.inserir(`INSERT INTO ${amb.PRI}.mvto_produtos (${colunas.map((c) => '`' + c + '`').join(', ')}) VALUES (${colunas.map((c) => ':' + c).join(', ')})`, base);
}

async function movimentarNaTransacao(amb, mov, opcoes, operacao = 'GRAVAR') {
	const entSai = validar(mov);
	await exigirLog(amb);
	const produto = numero(mov.produto);
	const setor = numero(mov.setor);
	const fatorQtde = numero(mov.fatorQtde) || 1;
	const documento = mov.documento || opcoes.documento;

	let linha = null;
	let qSetor = 0;
	let diferenca = 0;
	let preparoLotes = null;
	if (entSai !== 'X') {
		linha = await travarLinha(amb, produto, setor);
		qSetor = quantidadeNoSetor({ quantidade: mov.quantidade, fatorMovimento: fatorQtde, entSai, tipoMovimento: mov.tipoMovimento || '', linha: linha.calc });
		diferenca = entSai === 'E' ? qSetor : -qSetor;
		// Lotes/séries: exigidos, validados (soma, saldo do lote, série) e resolvidos/criados antes de gravar
		preparoLotes = await lotesServico.preparar(amb, { mov, entSai, produto, setor, quantidadeSetor: qSetor, opcoes });
		if (!mov.ignorarNegativo) await conferirNegativo(amb, opcoes, { produto, setor, linha, diferenca, filial: mov.filial || opcoes.filial });
	}
	const codigo = mov.semMovimento ? null : await gravarMvto(amb, mov, entSai, fatorQtde);
	const antes = linha ? linha.estoque : 0;
	let lotes = [];
	if (linha) {
		await aplicarNoSetor(amb, linha, diferenca);
		const idUnidade = (await amb.q(`SELECT ID_UNID_PROD FROM ${amb.PRI}.prod_setor WHERE CODIGO = :c`, { c: linha.codigo }))[0].ID_UNID_PROD;
		lotes = await aplicarLotes(amb, { produto, setor, linha, lotes: preparoLotes ? preparoLotes.lotes : [], fatorMovimento: fatorQtde, sinal: entSai === 'E' ? 1 : -1, chave: numero(mov.chave), item: numero(mov.item), tipo: mov.tipo, entSai, gravarMovimento: !mov.semMovimento, idUnidade, parcial: numero(mov.colunas && mov.colunas.ENCERRAMENTO_PARCIAL_ID) });
		agendarAviso(amb, produto, setor, linha.codigo);
	}
	await registrarLog(amb, opcoes, {
		operacao, documento, mvto: codigo, tipo: mov.tipo, entSai, produto, setor, quantidade: mov.quantidade, fator: fatorQtde,
		qtdSetor: diferenca, antes, depois: linha ? linha.estoque : 0, lotes,
		observacao: [mov.observacao, ...(preparoLotes ? preparoLotes.avisos : [])].filter(Boolean).join(' '),
	});
	return {
		codigo, diferenca, quantidadeSetor: qSetor, saldoAntes: antes, saldoDepois: linha ? linha.estoque : 0, linhaCriada: !!(linha && linha.criada), prodSetor: linha ? linha.codigo : null,
		lotes, avisos: preparoLotes ? preparoLotes.avisos : [],
	};
}

/** Trava as linhas (produto, setor) em ordem fixa antes de gravar, para duas gravações nunca se esperarem em cruz. */
async function travarEmOrdem(amb, pares) {
	const unicos = [...new Map(pares.filter((p) => numero(p.produto) > 0 && numero(p.setor) > 0).map((p) => [`${numero(p.produto)}:${numero(p.setor)}`, p])).values()]
		.sort((a, b) => numero(a.produto) - numero(b.produto) || numero(a.setor) - numero(b.setor));
	for (const p of unicos) await travarLinha(amb, numero(p.produto), numero(p.setor));
}

async function movimentar(mov, opcoes = {}) {
	const amb = ambiente(opcoes);
	return movimentarNaTransacao(amb, mov, opcoes);
}

async function movimentarVarios(lista, opcoes = {}) {
	const amb = ambiente(opcoes);
	lista.forEach(validar);
	await travarEmOrdem(amb, lista.filter((m) => String(m.entSai).toUpperCase() !== 'X'));
	const resultados = [];
	for (const mov of lista) resultados.push(await movimentarNaTransacao(amb, mov, opcoes));
	return resultados;
}

/* ------------------------------------------------------------------ estornar */

async function lerMovimento(amb, codigo) {
	const [m] = await amb.q(`SELECT CODIGO, CHAVE_MVTO, ITEM, TIPO, ENT_SAI, PRODUTO, SETOR, QUANTIDADE, FATOR_QTDE, CANCELADA, ENCERRAMENTO_PARCIAL_ID
		FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
	return m || null;
}

/**
 * Quantidade que a gravação aplicou no setor, recalculada para o estorno de um movimento sem log próprio: a quantidade
 * do documento (mvto.QUANTIDADE / FATOR_QTDE, pois mvto.QUANTIDADE está na unidade base) na mesma fórmula e no mesmo
 * sentido (E/S) da gravação (AjustEstSetor). Diverge de propósito da exclusão de nota do desktop (DADOS.pas, que passa
 * a quantidade base com o tipo ESTORNO_FATURAMENTO): com o fator do documento igual ao do setor ela devolvia a
 * quantidade base inteira (ex.: 20 UND × 6,25 = 125 UND em vez de 20). Sempre positiva.
 */
function quantidadeDoEstorno({ quantidadeBase, fatorMovimento, entSaiOriginal, linha = {} }) {
	const fm = numero(fatorMovimento) || 1;
	return quantidadeNoSetor({ quantidade: numero(quantidadeBase) / fm, fatorMovimento: fm, entSai: entSaiOriginal, linha });
}

/** Linhas de mvto_lotes_series da mesma ponta do movimento (setor e E/S); as antigas, sem SETOR, valem para as duas. */
const FILTRO_PONTA = '(SETOR IS NULL OR SETOR = 0 OR (SETOR = :setor AND (ENT_SAI IS NULL OR ENT_SAI = :entSai)))';

/**
 * As entradas de uma OP (tipo P: encerramentos parciais e o final) têm a mesma CHAVE/ITEM/TIPO: o que separa os lotes de
 * cada uma é o apontamento do encerramento parcial (ENCERRAMENTO_PARCIAL_ID; vazio ou 0 = encerramento final).
 */
const filtroParcial = (m) => (m.TIPO === 'P' ? ` AND IFNULL(ENCERRAMENTO_PARCIAL_ID, 0) = ${numero(m.ENCERRAMENTO_PARCIAL_ID)}` : '');

/** O que o movimento aplicou no setor e nos lotes, para devolver. */
async function diferencaDoEstorno(amb, m, linha) {
	const quantidade = numero(m.QUANTIDADE);
	const fm = numero(m.FATOR_QTDE) || 1;
	const oposto = m.ENT_SAI === 'E' ? 'S' : 'E';
	const sinal = m.ENT_SAI === 'E' ? -1 : 1;

	// 1. Gravado pela rotina: o log tem a quantidade exata aplicada
	const [log] = await amb.q(`SELECT QUANTIDADE_SETOR, LOTES FROM ${amb.XLOG}.log_estoque
		WHERE MVTO_CODIGO = :codigo AND OPERACAO IN ('GRAVAR', 'DEFINIR_SALDO') ORDER BY ID DESC LIMIT 1`, { codigo: m.CODIGO });
	if (log) {
		let lotes = [];
		try { lotes = JSON.parse(log.LOTES || '[]'); } catch (e) { lotes = []; }
		return { diferenca: -numero(log.QUANTIDADE_SETOR), lotes: lotes.map((l) => ({ loteSerie: l.lote_serie, quantidade: l.quantidade, quantidadeSetor: -numero(l.quantidade_setor) })), regra: 'log' };
	}

	const lotesMvto = await amb.q(`SELECT LOTE_SERIE, QUANTIDADE FROM ${amb.PRI}.mvto_lotes_series WHERE CHAVE_MVTO = :chave AND ITEM = :item AND TIPO = :tipo AND ${FILTRO_PONTA}${filtroParcial(m)}`,
		{ chave: m.CHAVE_MVTO, item: m.ITEM, tipo: m.TIPO, setor: numero(m.SETOR), entSai: m.ENT_SAI });
	// Balanço do desktop grava QUANTIDADE com sinal: o sentido vem do movimento
	const lotes = lotesMvto.map((l) => ({ loteSerie: l.LOTE_SERIE, quantidade: Math.abs(numero(l.QUANTIDADE)), quantidadeSetor: sinal * quantidadeLoteNoSetor({ quantidade: Math.abs(numero(l.QUANTIDADE)), fatorMovimento: fm, linha: linha.calc }) }));
	const pelaGravacao = () => arred(sinal * quantidadeDoEstorno({ quantidadeBase: quantidade, fatorMovimento: fm, entSaiOriginal: m.ENT_SAI, linha: linha.calc }));

	// 2. Nota (F) gravada fora da rotina: por referência, como a exclusão do desktop (DADOS.pas), ou o movimento inteiro
	//    na quantidade do documento (quantidadeDoEstorno)
	if (m.TIPO === 'F') {
		const refs = await amb.q(`SELECT QUANTIDADE FROM ${amb.PRI}.ref_mvto WHERE MOVIMENTACAO = :chave AND ITEM = :item`, { chave: m.CHAVE_MVTO, item: m.ITEM });
		if (refs.length) {
			const q = refs.reduce((s, r) => s + quantidadeNoSetor({ quantidade: r.QUANTIDADE, fatorMovimento: fm, entSai: oposto, linha: linha.calc }), 0);
			return { diferenca: arred(sinal * q), lotes, regra: 'desktop_referencias' };
		}
		return { diferenca: pelaGravacao(), lotes, regra: 'documento' };
	}
	// 3. Encerramento do PPCP gravado antes da rotina (P/PU): desfaz com a regra que o gravou
	if (m.TIPO === 'P' || m.TIPO === 'PU') {
		const [ent] = await amb.q(`SELECT FATOR_QTDE FROM ${amb.PUB}.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S' LIMIT 1`, { produto: m.PRODUTO });
		const aplicada = diferencaSetorPpcpLegado({ entrada: m.ENT_SAI === 'E', quantidade: quantidade / fm, fatorMovimento: fm, fatorSetor: linha.fatorLinha, fatorEntrada: ent && ent.FATOR_QTDE });
		return { diferenca: -aplicada, lotes, regra: 'ppcp_legado' };
	}
	// 4. Demais tipos (acerto, transferência... gravados pelo desktop): a quantidade do documento na fórmula da gravação
	return { diferenca: pelaGravacao(), lotes, regra: 'documento' };
}

async function estornarNaTransacao(amb, codigo, opcoes) {
	await exigirLog(amb);
	const m = await lerMovimento(amb, codigo);
	if (!m) return null;
	const produto = numero(m.PRODUTO);
	const setor = numero(m.SETOR);
	const mexe = ['E', 'S'].includes(m.ENT_SAI) && produto > 0 && setor > 0 && numero(m.QUANTIDADE) !== 0 && m.CANCELADA !== 'S';
	let linha = null;
	let calculo = { diferenca: 0, lotes: [], regra: 'sem_estoque' };
	let antes = 0;
	let lotes = [];
	if (mexe) {
		linha = await travarLinha(amb, produto, setor);
		calculo = await diferencaDoEstorno(amb, m, linha);
		antes = linha.estoque;
		await aplicarNoSetor(amb, linha, calculo.diferenca);
		const [ps] = await amb.q(`SELECT ID_UNID_PROD FROM ${amb.PRI}.prod_setor WHERE CODIGO = :c`, { c: linha.codigo });
		lotes = await aplicarLotes(amb, { produto, setor, linha, lotes: calculo.lotes, fatorMovimento: numero(m.FATOR_QTDE) || 1, sinal: 1, gravarMovimento: false, idUnidade: ps.ID_UNID_PROD });
		agendarAviso(amb, produto, setor, linha.codigo);
	}
	// Só os lotes desta ponta (setor e E/S): a transferência T tem as duas pontas com a mesma CHAVE/ITEM/TIPO.
	// Linhas antigas sem SETOR (gravadas antes do campo) continuam saindo pela chave, como antes.
	await amb.exec(`DELETE FROM ${amb.PRI}.mvto_lotes_series WHERE CHAVE_MVTO = :chave AND ITEM = :item AND TIPO = :tipo AND ${FILTRO_PONTA}${filtroParcial(m)}`,
		{ chave: m.CHAVE_MVTO, item: m.ITEM, tipo: m.TIPO, setor: numero(m.SETOR), entSai: m.ENT_SAI });
	// Cancelamento do faturamento (services/financeiro/faturamento_cancelamento.js / manterItem ou manterCancelado): o estoque volta, mas o item fica na
	// nota cancelada, marcado como cancelado, como o CancelarFatur do desktop (FuncoesVendas.pas l. 12301-12306)
	if (opcoes.manterItem || opcoes.manterCancelado) await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET CANCELADA = 'S' WHERE CODIGO = :codigo`, { codigo: m.CODIGO });
	else await amb.exec(`DELETE FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :codigo`, { codigo: m.CODIGO });
	await registrarLog(amb, opcoes, {
		operacao: 'ESTORNAR', mvto: m.CODIGO, tipo: m.TIPO, entSai: m.ENT_SAI, produto, setor,
		quantidade: numero(m.QUANTIDADE) / (numero(m.FATOR_QTDE) || 1), fator: numero(m.FATOR_QTDE) || 1,
		qtdSetor: calculo.diferenca, antes, depois: linha ? linha.estoque : 0, lotes,
		observacao: `${opcoes.observacao ? opcoes.observacao + '; ' : ''}chave ${m.CHAVE_MVTO} item ${m.ITEM}; regra ${calculo.regra}`,
	});
	return { codigo: m.CODIGO, diferenca: calculo.diferenca, regra: calculo.regra, saldoAntes: antes, saldoDepois: linha ? linha.estoque : 0 };
}

async function estornar(codigo, opcoes = {}) {
	const amb = ambiente(opcoes);
	return estornarNaTransacao(amb, numero(codigo), opcoes);
}

async function estornarVarios(codigos, opcoes = {}) {
	const amb = ambiente(opcoes);
	const lista = [...new Set(codigos.map(numero).filter(Boolean))];
	if (!lista.length) return [];
	const movimentos = await amb.q(`SELECT CODIGO, PRODUTO, SETOR, ENT_SAI FROM ${amb.PRI}.mvto_produtos WHERE CODIGO IN (:lista)`, { lista });
	await travarEmOrdem(amb, movimentos.filter((m) => ['E', 'S'].includes(m.ENT_SAI)).map((m) => ({ produto: m.PRODUTO, setor: m.SETOR })));
	const resultados = [];
	for (const codigo of lista) resultados.push(await estornarNaTransacao(amb, codigo, opcoes));
	return resultados.filter(Boolean);
}

/* ------------------------------------------------------------------ definir saldo e conversão de unidade */

/** Acerto/balanço: grava o movimento da diferença até o saldo informado (na unidade do setor). */
async function definirSaldo(dados, opcoes = {}) {
	const amb = ambiente(opcoes);
	const produto = numero(dados.produto);
	const setor = numero(dados.setor);
	if (!(produto > 0) || !(setor > 0)) throw new ErroEstoque(422, 'Informe o produto e o setor do saldo.');
	const saldo = arred(dados.saldo);
	const linha = await travarLinha(amb, produto, setor);
	const diferenca = arred(saldo - linha.estoque);
	if (diferenca === 0) return { diferenca: 0, saldoAntes: linha.estoque, saldoDepois: linha.estoque, codigo: null };
	// Fator igual ao da unidade do setor: a fórmula aplica a quantidade sem conversão
	return movimentarNaTransacao(amb, {
		...dados, entSai: diferenca > 0 ? 'E' : 'S', quantidade: Math.abs(diferenca), fatorQtde: linha.calc.fatorUnidade || 1, tipo: dados.tipo || 'A',
	}, opcoes, 'DEFINIR_SALDO');
}

/**
 * Troca da unidade padrão de entrada do produto (CadProdutos.pas, "conversão do estoque para a nova unidade"): o
 * saldo de cada setor passa para a nova unidade (saldo / fator novo × fator antigo) e a linha passa a apontar para
 * ela. Não grava movimento: a quantidade física não muda, só a unidade em que é contada; fica no log próprio.
 * Sem fatorAntigo (a unidade de entrada é a mesma), só atualiza a unidade/fator das linhas, como o desktop.
 */
async function converterUnidade({ produto, idUnidade, fatorNovo, fatorAntigo }, opcoes = {}) {
	const amb = ambiente(opcoes);
	produto = numero(produto);
	await exigirLog(amb);
	const linhas = await amb.q(`SELECT CODIGO, SETOR, ESTOQUE FROM ${amb.PRI}.prod_setor WHERE PRODUTO = :produto ORDER BY SETOR, LIG_COD_REFERENCIA FOR UPDATE`, { produto });
	const fn = numero(fatorNovo) || 1;
	const fa = numero(fatorAntigo);
	let convertidas = 0;
	for (const l of linhas) {
		const antes = numero(l.ESTOQUE);
		const depois = fa > 0 && antes !== 0 ? arred((antes / fn) * fa) : antes;
		await amb.exec(`UPDATE ${amb.PRI}.prod_setor SET ESTOQUE = :depois, ID_UNID_PROD = :unid, FATOR_QTDE = :fator WHERE CODIGO = :codigo`,
			{ depois, unid: numero(idUnidade) || null, fator: fn, codigo: l.CODIGO });
		if (depois !== antes) {
			convertidas++;
			await registrarLog(amb, opcoes, {
				operacao: 'CONVERTER_UNIDADE', produto, setor: l.SETOR, quantidade: 0, fator: fn, qtdSetor: arred(depois - antes), antes, depois,
				observacao: `unidade de entrada trocada: fator ${qtd(fa)} → ${qtd(fn)}`,
			});
			agendarAviso(amb, produto, numero(l.SETOR), numero(l.CODIGO));
		}
	}
	return { linhas: linhas.length, convertidas };
}

/** Produto novo: linhas zeradas de prod_setor nos setores ativos, com a unidade de entrada (não altera saldo). */
async function criarLinhasSetores(produto, opcoes = {}) {
	const amb = ambiente(opcoes);
	produto = numero(produto);
	const [ent] = await amb.q(`SELECT CODIGO, FATOR_QTDE FROM ${amb.PUB}.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S' ORDER BY ITEM LIMIT 1`, { produto });
	const [r] = await amb.seq.query(`INSERT IGNORE INTO ${amb.PRI}.prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, LOCAL_PRODUTO, ID_UNID_PROD, FATOR_QTDE)
		SELECT s.CODIGO, :produto, 0, 0, '', :unid, :fator FROM ${amb.PRI}.setores s WHERE s.ATIVO = 'S'`,
	{ replacements: { produto, unid: ent ? ent.CODIGO : null, fator: ent ? numero(ent.FATOR_QTDE) || 1 : 1 }, transaction: amb.transaction });
	return r && r.affectedRows !== undefined ? r.affectedRows : 0;
}

/**
 * Requisição/transferência entre setores (movinterno): grava em lotes_series_movint os lotes escolhidos de cada item,
 * validados como saída do setor de origem (services/estoque/lotes.js::reservarMovint). Não mexe em saldo: o desktop
 * aplica esses lotes ao efetuar. dados = { codigo, origem, itens: [{ produto, quantidade, lotes }] }.
 */
async function reservarLotesMovint(dados, opcoes = {}) {
	const amb = ambiente(opcoes);
	return lotesServico.reservarMovint(amb, { ...dados, opcoes });
}

/** Apaga os lotes escolhidos de uma requisição/transferência (exclusão antes de efetuar). */
async function apagarLotesMovint(codigo, opcoes = {}) {
	const amb = ambiente(opcoes);
	return lotesServico.apagarMovint(amb, codigo);
}

/* Etapa 5 de lotes/séries: reservas e vínculos de lote por documento (services/estoque/lotes.js) */

/** Apaga a separação de lotes (lotes_series_orca) de um pedido de venda ({ orcamento }) ou de uma OP ({ producao }). */
async function apagarReservaLotesOrca(dados, opcoes = {}) {
	return lotesServico.apagarReservaOrca(ambiente(opcoes), dados);
}

/**
 * Separação de lotes do pedido de venda ao encerrar a separação (lotes_series_orca; não mexe em saldo):
 * { orcamento, setor, itens: [{ sequencia, produto, quantidade, lotes }] }. Ver lotes.reservarOrca.
 */
async function reservarLotesOrca(dados, opcoes = {}) {
	return lotesServico.reservarOrca(ambiente(opcoes), { ...dados, opcoes });
}

/**
 * Separação de estoque da ordem de produção (424.05; lotes_series_orca com LIG_ID_PRODUCAO; não mexe em saldo):
 * { producao, itens: [{ item, produto, setor, lotes }] }, a separação completa da ordem. Ver lotes.reservarProducao.
 */
async function reservarLotesProducao(dados, opcoes = {}) {
	return lotesServico.reservarProducao(ambiente(opcoes), dados);
}

/** Lotes do pedido de compra ao baixar, alterar ou reabrir ({ ordem, acao: 'baixar' | 'alterar' | 'reabrir' }). */
async function lotesPedidoCompra(dados, opcoes = {}) {
	return lotesServico.lotesPedidoCompra(ambiente(opcoes), dados);
}

/**
 * Conferência do recebimento do pedido de compra (lotes_series_comp; cria o lote novo com o fornecedor do pedido, não
 * mexe em saldo): { ordem, fornecedor, itens: [{ sequencia, produto, quantidade, lotes }] }. Ver lotes.separarCompra.
 */
async function separarLotesCompra(dados, opcoes = {}) {
	return lotesServico.separarCompra(ambiente(opcoes), { ...dados, opcoes });
}

/** Lote de montagem finalizado: lotes usados dos componentes e lotes do produto montado ({ lote, componentes, acabados }). */
async function concluirLotesMontagem(dados, opcoes = {}) {
	return lotesServico.concluirMontagem(ambiente(opcoes), dados);
}

/** Exclusão do lote de montagem (ou de um item dele) sem produção: apaga os lotes/séries vinculados ({ lote, item? }). */
async function apagarLotesMontagem(dados, opcoes = {}) {
	return lotesServico.apagarMontagem(ambiente(opcoes), dados);
}

/**
 * Lotes do ajuste de empenho da OP (PPCP > Ajuste de empenho, services/ppcp/ajuste_empenho.js): troca os lotes do item
 * em lotes_series_empenho ({ producao, item, lotes: [{ lote_serie, quantidade, tipo: 'U' | 'P' }] }; lista vazia apaga).
 * Não mexe em saldo: o encerramento da OP baixa por esses lotes. Ver lotes.gravarEmpenho.
 */
async function gravarLotesEmpenho(dados, opcoes = {}) {
	return lotesServico.gravarEmpenho(ambiente(opcoes), dados);
}

/** Estorno da montagem de um item do lote: tira dos vínculos de lote o que concluirLotesMontagem somou. */
async function estornarLotesMontagem(dados, opcoes = {}) {
	return lotesServico.estornarMontagem(ambiente(opcoes), dados);
}

/** Trava (FOR UPDATE) as linhas de prod_setor dos pares em ordem fixa (produto, setor), criando as que faltam. */
async function travarLinhas(pares, opcoes = {}) {
	await travarEmOrdem(ambiente(opcoes), pares || []);
}

/**
 * Saldo do produto no setor para uma saída, na unidade do movimento (fatorQtde; a mesma fórmula da gravação, ao
 * contrário), com a linha travada, e se a empresa do setor permite estoque negativo (empresas.ESTOQUE_ZERADO).
 * Só leitura: serve para quem baixa o que houver e deixa o resto pendente (services/estoque/montagem.js).
 */
async function saldoParaSaida({ produto, setor, fatorQtde = 1, filial = 0 }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const linha = await travarLinha(amb, numero(produto), numero(setor));
	const porUnidade = quantidadeNoSetor({ quantidade: 1, fatorMovimento: numero(fatorQtde) || 1, entSai: 'S', linha: linha.calc }) || 1;
	const regra = await permiteNegativo(amb, numero(setor), filial);
	return { saldo: arred(linha.estoque / porUnidade), saldoSetor: linha.estoque, permiteNegativo: regra.permite };
}

/*
 * Separação de Faturamento (services/vendas/separacao_faturamento, TForm_SeparFatur/TForm_SeparacaoFatur do desktop):
 * quantidade separada e expedida dos itens do faturamento em mvto_produtos, nas linhas TIPO 'F' e 'ORIGEM' do mesmo
 * item, como o desktop. Não mexem em saldo nem em lote; quem chama já travou o faturamento e os itens.
 */

/**
 * Grava a quantidade separada (unidade base): `itens` [{ item, quantidade }] ou, com `tudo`, QTDE_SEPARADA = QUANTIDADE
 * em todos os itens (separação automática da empresa no estorno da expedição).
 */
async function gravarSeparacaoFaturamento({ faturamento, itens = [], tudo = false }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0)) throw new ErroEstoque(422, 'Faturamento não informado para gravar a separação.');
	const onde = `TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id`;
	if (tudo) {
		await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET QTDE_SEPARADA = QUANTIDADE WHERE ${onde}`, { id });
		return;
	}
	for (const i of itens) {
		await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET QTDE_SEPARADA = :q WHERE ${onde} AND ITEM = :item`, { q: numero(i.quantidade), id, item: numero(i.item) });
	}
}

/** Zera a quantidade expedida dos itens do faturamento (estorno da situação da expedição). */
async function zerarExpedicaoFaturamento({ faturamento }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0)) throw new ErroEstoque(422, 'Faturamento não informado para estornar a expedição.');
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET QTDE_EXPEDIDA = 0 WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id`, { id });
}

/*
 * Expedições (services/vendas/expedicoes, Entregue/Aguardando do TForm_Expedicoes do desktop). Na entrega, o que estava
 * separado passa a expedido (linhas TIPO 'F' e 'ORIGEM') e, para os itens que baixam estoque só na expedição
 * (mvto_produtos.ENT_SAI = 'X' na nota), nasce a linha TIPO 'E' (cópia do item com QUANTIDADE = expedida) e a saída
 * sai do setor. Voltar a "aguardando" desfaz as duas coisas. Quem chama já travou a expedição.
 *
 * Diferenças de propósito do desktop (Expedicoes.pas):
 *   - a saída vai direto do setor do item (ou da transação, sem setor no item); o desktop transferia para o setor da
 *     transação e dava saída de lá, com o mesmo saldo final;
 *   - a quantidade aplicada no setor segue a fórmula da rotina sobre a quantidade do documento (expedida / fator), como
 *     quantidadeDoEstorno; o desktop passava a quantidade base e, com fator ≠ 1, baixava a mais;
 *   - lotes/séries não são movimentados (o desktop também não movimentava);
 *   - o estorno devolve o que o log da gravação aplicou; a linha E gravada pelo desktop (sem log) é devolvida pela mesma
 *     conta do desktop (o estorno do desktop falhava com erro de SQL depois de já ter mudado parte dos dados).
 */

/** Na entrega: o separado das notas passa a expedido (QTDE_EXPEDIDA += QTDE_SEPARADA, QTDE_SEPARADA = 0), como o desktop. */
async function expedirSeparadoFaturamentos({ faturamentos = [] }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const ids = [...new Set(faturamentos.map(numero).filter((n) => n > 0))];
	if (!ids.length) return;
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET QTDE_EXPEDIDA = QTDE_EXPEDIDA + QTDE_SEPARADA, QTDE_SEPARADA = 0
		WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO IN (:ids)`, { ids });
}

/**
 * Ao voltar a aguardar: devolve ao separado a quantidade que a expedição expediu do item (prod_fatur_exped). O desktop
 * sobrescrevia a quantidade separada; aqui ela é somada, sem passar do que falta expedir.
 */
async function devolverExpedidoItemFaturamento({ faturamento, item, quantidade }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0) || !(numero(item) > 0)) throw new ErroEstoque(422, 'Faturamento ou item não informado para devolver a quantidade expedida.');
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET QTDE_EXPEDIDA = GREATEST(QTDE_EXPEDIDA - :q, 0),
			QTDE_SEPARADA = LEAST(QTDE_SEPARADA + :q, GREATEST(QUANTIDADE - GREATEST(QTDE_EXPEDIDA - :q, 0), 0))
		WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id AND ITEM = :item`, { q: numero(quantidade), id, item: numero(item) });
}

// Colunas copiadas do item da nota para a linha TIPO 'E' (as do INSERT do desktop, Expedicoes.pas)
const COLUNAS_COPIA_EXPEDICAO = [
	'ENT_SAI', 'MOV_SALDO', 'PRODUTO', 'GRADE', 'COMPLEMENTO', 'UNIDADE', 'ITEM_UNID', 'FATOR_VAL', 'FATOR_QTDE', 'VALOR_UNITARIO', 'VALOR_DESCONTO', 'TOTAL',
	'CUSTO_ADIC', 'TEC', 'CFOP', 'REGRA_IPI', 'CST_IPI', 'TIPO_TRIBUT_IPI', 'ALIQ_VAL_IPI', 'FRETE_IPI', 'JUST_IPI', 'REGRA_ICMS', 'CST', 'IND_ALIQ_ECF', 'ALIQ_ICMS',
	'REC_ICMS', 'INCI_ICMS', 'DIFER', 'INCI_ICMS_SUB', 'JUST_ICMS', 'ALIQ_SUBST', 'INCID_SUBST', 'MARG_SUBST', 'APLIC_MVA', 'ALIQ_SUBTR', 'INCID_SUBTR', 'JUST_SUBST',
	'PAUTA_SUBST', 'JUST_INCLUSAO_DIG', 'REGRA_COFINS', 'CST_COFINS', 'ALIQ_COFINS', 'UNIT_COFINS', 'ALIQ_COFINS_ST', 'UNIT_COFINS_ST', 'CST_PIS', 'ALIQ_PIS', 'UNIT_PIS',
	'ALIQ_PIS_ST', 'UNIT_PIS_ST', 'DESP_ADUAN', 'IOF', 'OUTRAS_DESP', 'FRETE', 'SEGURO', 'DATA_MVTO', 'PRECO_TABELA', 'TABELA', 'COD_TABELA', 'CUSTO_MEDIO', 'ULT_CUSTO',
	'COMP_MARGEM', 'LBV', 'CANCELADA', 'SETOR', 'VEIO_PED', 'HORA_MVTO', 'STATUS', 'INCIDENCIA_PIS', 'INCIDENCIA_COFINS', 'INCIDENCIA_IPI_PIS', 'INCIDENCIA_IPI_COFINS',
	'INCIDENCIA_II_PIS', 'INCIDENCIA_II_COFINS', 'INCIDENCIA_OUTRAS_PIS', 'INCIDENCIA_OUTRAS_COFINS',
];
const cacheColunasMvto = new Map();
async function colunasCopiaExpedicao(amb) {
	if (!cacheColunasMvto.has(amb.prefixo)) {
		const existentes = new Set((await amb.q(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'mvto_produtos'`,
			{ banco: amb.PRI })).map((l) => l.c));
		cacheColunasMvto.set(amb.prefixo, COLUNAS_COPIA_EXPEDICAO.filter((c) => existentes.has(c)));
	}
	return cacheColunasMvto.get(amb.prefixo);
}

/**
 * Entrega da expedição, item que baixa estoque na expedição (TIPO 'F', ENT_SAI 'X'): grava a linha TIPO 'E' (cópia do
 * item, QUANTIDADE = expedida, ENT_SAI 'X' como o desktop) e dá a saída no `setor`. Item sem quantidade expedida não gera
 * nada (devolve null). opcoes.liberarNegativo / filial valem como em movimentar().
 * Devolve { codigo, setor, diferenca, saldoAntes, saldoDepois }.
 */
async function expedirItemFaturamento({ codigoMvto, setor, expedicao = 0 }, opcoes = {}) {
	const amb = ambiente(opcoes);
	await exigirLog(amb);
	const [m] = await amb.q(`SELECT CODIGO, CHAVE_MVTO, ITEM, ENT_SAI, PRODUTO, QTDE_EXPEDIDA, FATOR_QTDE FROM ${amb.PRI}.mvto_produtos
		WHERE CODIGO = :c AND TIPO = 'F' FOR UPDATE`, { c: numero(codigoMvto) });
	if (!m) throw new ErroEstoque(422, `Item ${codigoMvto} do faturamento não encontrado para expedir.`);
	const base = numero(m.QTDE_EXPEDIDA);
	if (!(base > 0)) return null;
	const produto = numero(m.PRODUTO);
	const s = numero(setor);
	if (!(s > 0)) {
		throw new ErroEstoque(422, `O item ${m.ITEM} da nota (código ${m.CHAVE_MVTO}) não tem setor de estoque, nem a transação da nota: informe o setor na transação para expedir.`,
			[{ produto, setor: 0, motivo: 'sem setor' }]);
	}
	const colunas = await colunasCopiaExpedicao(amb);
	const lista = colunas.map((c) => '`' + c + '`').join(', ');
	const codigo = await amb.inserir(`INSERT INTO ${amb.PRI}.mvto_produtos (CHAVE_MVTO, ITEM, TIPO, QUANTIDADE, QTDE_SEPARADA, QTDE_EXPEDIDA, ${lista})
		SELECT CHAVE_MVTO, ITEM, 'E', QTDE_EXPEDIDA, 0, 0, ${lista} FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :c`, { c: m.CODIGO });
	const fm = numero(m.FATOR_QTDE) || 1;
	const linha = await travarLinha(amb, produto, s);
	const qSetor = quantidadeNoSetor({ quantidade: base / fm, fatorMovimento: fm, entSai: 'S', linha: linha.calc });
	const diferenca = -qSetor;
	await conferirNegativo(amb, opcoes, { produto, setor: s, linha, diferenca, filial: opcoes.filial });
	const antes = linha.estoque;
	await aplicarNoSetor(amb, linha, diferenca);
	agendarAviso(amb, produto, s, linha.codigo);
	await registrarLog(amb, opcoes, {
		operacao: 'GRAVAR', documento: { tipo: 'EXPEDICAO', chave: expedicao, item: numero(m.ITEM) }, mvto: codigo, tipo: 'E', entSai: 'S', produto, setor: s,
		quantidade: base / fm, fator: fm, qtdSetor: diferenca, antes, depois: linha.estoque, observacao: `nota ${m.CHAVE_MVTO} item ${m.ITEM}`,
	});
	return { codigo, setor: s, diferenca, saldoAntes: antes, saldoDepois: linha.estoque };
}

/**
 * Volta a aguardar: devolve ao setor a saída da linha TIPO 'E' e apaga a linha. Gravada pela rotina: o setor e a
 * quantidade do log; gravada pelo desktop (sem log): `setorDesktop` (o setor que o desktop baixou: o do item, ou o da
 * transação) e a conta do desktop. Devolve { codigo, setor, diferenca, regra } ou null se a linha não existe.
 */
async function estornarExpedicaoItem({ codigoMvto, setorDesktop = 0, expedicao = 0 }, opcoes = {}) {
	const amb = ambiente(opcoes);
	await exigirLog(amb);
	const [m] = await amb.q(`SELECT CODIGO, CHAVE_MVTO, ITEM, PRODUTO, QUANTIDADE, FATOR_QTDE FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :c AND TIPO = 'E' FOR UPDATE`,
		{ c: numero(codigoMvto) });
	if (!m) return null;
	const produto = numero(m.PRODUTO);
	const fm = numero(m.FATOR_QTDE) || 1;
	const [log] = await amb.q(`SELECT SETOR, QUANTIDADE_SETOR FROM ${amb.XLOG}.log_estoque WHERE MVTO_CODIGO = :c AND OPERACAO = 'GRAVAR' AND DOC_TIPO = 'EXPEDICAO' ORDER BY ID DESC LIMIT 1`, { c: m.CODIGO });
	let setor = log ? numero(log.SETOR) : numero(setorDesktop);
	let linha = null;
	let diferenca = 0;
	let antes = 0;
	if (setor > 0 && produto > 0) {
		linha = await travarLinha(amb, produto, setor);
		diferenca = log ? -numero(log.QUANTIDADE_SETOR) : quantidadeNoSetor({ quantidade: numero(m.QUANTIDADE), fatorMovimento: fm, entSai: 'S', linha: linha.calc });
		antes = linha.estoque;
		await aplicarNoSetor(amb, linha, diferenca);
		agendarAviso(amb, produto, setor, linha.codigo);
	} else {
		setor = 0;
	}
	await amb.exec(`DELETE FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :c`, { c: m.CODIGO });
	const regra = log ? 'log' : (setor ? 'desktop' : 'sem_setor');
	await registrarLog(amb, opcoes, {
		operacao: 'ESTORNAR', documento: { tipo: 'EXPEDICAO', chave: expedicao, item: numero(m.ITEM) }, mvto: m.CODIGO, tipo: 'E', entSai: 'S', produto, setor,
		quantidade: numero(m.QUANTIDADE) / fm, fator: fm, qtdSetor: diferenca, antes, depois: linha ? linha.estoque : 0,
		observacao: `nota ${m.CHAVE_MVTO} item ${m.ITEM}; regra ${regra}`,
	});
	return { codigo: m.CODIGO, setor, diferenca, regra };
}

/**
 * Gerenciador de faturamentos > Alterar custo: grava o custo (unidade base) do item do faturamento (TIPO F), como o
 * desktop. Não mexe em quantidade nem em saldo.
 */
async function alterarCustoItemFaturamento({ faturamento, item, custo }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0) || !(numero(item) > 0)) throw new ErroEstoque(422, 'Faturamento ou item não informado para alterar o custo.');
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET CUSTO_MEDIO = :v, ULT_CUSTO = :v WHERE CHAVE_MVTO = :id AND ITEM = :item AND TIPO = 'F'`,
		{ v: numero(custo), id, item: numero(item) });
}

/**
 * Nota de entrada de compra que recalculou o custo médio (services/precos/nota_entrada.js): os itens do produto na nota
 * (TIPO F) passam a ter o custo novo do cadastro, multiplicado pelo índice no produto indexado. Não mexe em quantidade
 * nem em saldo.
 */
async function atualizarCustoProdutoNota({ faturamento, produto, indice = 1 }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const nota = numero(faturamento);
	if (!(nota > 0) || !(numero(produto) > 0)) throw new ErroEstoque(422, 'Nota ou produto não informado para atualizar o custo do item.');
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos MP JOIN ${amb.PUB}.cad_prod P ON P.CODIGO = MP.PRODUTO
		SET MP.CUSTO_MEDIO = P.CUSTO_MEDIO * :indice, MP.ULT_CUSTO = P.ULT_CUSTO * :indice
		WHERE MP.CHAVE_MVTO = :nota AND MP.TIPO = 'F' AND MP.PRODUTO = :produto`, { indice: numero(indice) || 1, nota, produto: numero(produto) });
}

/**
 * Gerenciador de faturamentos > Alterar dados (data de saída): os movimentos de estoque do faturamento (itens e saldos)
 * passam para a nova data e hora, como o desktop. Não mexe em quantidade nem em saldo.
 */
async function alterarDataFaturamento({ faturamento, data, hora }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0) || !data) throw new ErroEstoque(422, 'Faturamento ou data não informados para alterar a data dos movimentos.');
	const h = hora || new Date().toTimeString().slice(0, 8);
	await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET DATA_MVTO = :d, HORA_MVTO = :h WHERE CHAVE_MVTO = :id AND TIPO IN ('F', 'ORIGEM')`, { d: data, h, id });
	await amb.exec(`UPDATE ${amb.PRI}.mvto_saldos SET DATA_MVTO = :d, HORA_MVTO = :h WHERE CHAVE_MVTO = :id`, { d: data, h, id });
}

// Colunas fiscais do item que a atualização dos impostos pelo XML da NF-e pode gravar (nada de quantidade, setor ou saldo)
const CAMPOS_FISCAIS_ITEM = new Set([
	'ALIQ_ICMS', 'ALIQ_PIS', 'ALIQ_PIS_ST', 'ALIQ_COFINS', 'CST', 'CST_PIS', 'CST_COFINS', 'ALIQ_VAL_IPI', 'CST_IPI',
	'ENQUADRAMENTO_LEGAL_IPI', 'ALIQ_FCP', 'INCIDENCIA_DIFAL', 'VALOR_DIFAL',
	// Alteração dos tributos da nota (services/financeiro/tributos_nota)
	'REGRA_ICMS', 'REGRA_FCP', 'REGRA_IPI', 'REGRA_COFINS', 'INCI_ICMS', 'DIFER', 'REC_ICMS', 'IND_ALIQ_ECF', 'JUST_ICMS',
	'INCID_SUBST', 'MARG_SUBST', 'PAUTA_SUBST', 'APLIC_MVA', 'ALIQ_SUBST', 'JUST_SUBST', 'INCID_SUBTR', 'ALIQ_SUBTR',
	'BASE_ICMS_MONOFASICO', 'ALIQUOTA_ICMS_MONOFASICO', 'VALOR_ICMS_MONOFASICO', 'TIPO_TRIBUT_IPI', 'FRETE_IPI', 'SUBTRAI_DESCONTO_BASE_IPI', 'JUST_IPI',
	'CREDITAR_ICMS', 'CREDITAR_ICMSST', 'CREDITAR_IPI',
]);

/**
 * Gerenciador de faturamentos > Atualizar impostos pelo XML e Alterar tributos: grava alíquotas e CST do item do faturamento (TIPO F).
 * Recusa coluna fora de CAMPOS_FISCAIS_ITEM. Devolve o resultado do UPDATE (affectedRows).
 */
async function atualizarFiscalItemFaturamento({ faturamento, item, campos = {} }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const id = numero(faturamento);
	if (!(id > 0) || !(numero(item) > 0)) throw new ErroEstoque(422, 'Faturamento ou item não informado para atualizar os impostos.');
	const nomes = Object.keys(campos);
	const invalidos = nomes.filter((c) => !CAMPOS_FISCAIS_ITEM.has(c));
	if (invalidos.length) throw new ErroEstoque(422, `Campo(s) que não são impostos do item: ${invalidos.join(', ')}.`);
	if (!nomes.length) return { affectedRows: 0 };
	const [r] = await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET ${nomes.map((c) => `${c} = :${c}`).join(', ')}
		WHERE CHAVE_MVTO = :id AND ITEM = :item AND TIPO = 'F'`, { ...campos, id, item: numero(item) });
	return r;
}

/*
 * Contábil > Inventários > Gerar diferenças do bloco K280 (CONTABIL/Inventarios.pas do desktop): linhas TIPO 'I' de
 * mvto_produtos com a diferença de quantidade de cada produto em relação ao inventário anterior (CHAVE_MVTO = número
 * do inventário, ITEM sequencial, MOV_SALDO 'N', setor 1, custos zerados, data = data final do inventário anterior),
 * com as mesmas colunas que o desktop grava. São só informação para o SPED (bloco K280): não mexem no saldo dos
 * setores nem gravam o log de estoque, por isso não passam por movimentar().
 */

/** Apaga as diferenças do K280 do inventário (TIPO 'I' com CHAVE_MVTO = número do inventário). */
async function apagarDiferencasInventario({ inventario }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const codigo = numero(inventario);
	if (!(codigo > 0)) throw new ErroEstoque(422, 'Inventário não informado para apagar as diferenças do bloco K280.');
	await amb.exec(`DELETE FROM ${amb.PRI}.mvto_produtos WHERE TIPO = 'I' AND CHAVE_MVTO = :codigo`, { codigo });
}

/**
 * Regrava as diferenças do K280 do inventário: apaga as que havia e grava uma linha por produto com diferença
 * (linhas: [{ produto, diferenca (atual − anterior, com sinal), unidade, itemUnid, fatorVal, fatorQtde }]; diferença
 * negativa = saída 'S', positiva = entrada 'E', zero fica de fora). Devolve quantas linhas gravou.
 */
async function gravarDiferencasInventario({ inventario, data, hora, linhas = [] }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const codigo = numero(inventario);
	if (!(codigo > 0)) throw new ErroEstoque(422, 'Inventário não informado para gravar as diferenças do bloco K280.');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new ErroEstoque(422, 'Data do inventário anterior não informada para as diferenças do bloco K280.');
	await apagarDiferencasInventario({ inventario: codigo }, opcoes);
	const h = hora || agoraLocal().hora;
	const valores = linhas.filter((l) => numero(l.produto) > 0 && !igual(l.diferenca, 0)).map((l, i) => [
		codigo, i + 1, 'I', numero(l.diferenca) < 0 ? 'S' : 'E', 'N', numero(l.produto), 0, String(l.unidade || '').slice(0, 6),
		numero(l.itemUnid), numero(l.fatorVal), numero(l.fatorQtde), arred(Math.abs(numero(l.diferenca)), 7), data, h, 0, 0, 1,
	]);
	for (let i = 0; i < valores.length; i += 500) {
		const lote = valores.slice(i, i + 500);
		await amb.exec(`INSERT INTO ${amb.PRI}.mvto_produtos (CHAVE_MVTO, ITEM, TIPO, ENT_SAI, MOV_SALDO, PRODUTO, GRADE, UNIDADE, ITEM_UNID,
			FATOR_VAL, FATOR_QTDE, QUANTIDADE, DATA_MVTO, HORA_MVTO, CUSTO_MEDIO, ULT_CUSTO, SETOR)
			VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`, lote.flat());
	}
	return valores.length;
}

/*
 * Contábil > Inventário > Correção inventário SPED (CONTABIL/forms_cadastro/u_cadastroCorrecaoInventarioSped.pas do
 * desktop, corrigido no commit 40a366ca4): lançamento manual de uma linha TIPO 'I' no inventário encerrado, com as
 * mesmas colunas que o desktop grava (STATUS 'A'; setor, custos e MOV_SALDO ficam no padrão do banco). Como as
 * diferenças do K280, é só informação para o SPED: não mexe no saldo dos setores nem grava o log de estoque.
 */

const COLUNAS_CORRECAO = ['ENT_SAI', 'PRODUTO', 'QUANTIDADE', 'DATA_MVTO', 'UNIDADE', 'ITEM_UNID', 'FATOR_VAL', 'FATOR_QTDE'];

/**
 * Inclui (sem codigo) ou altera (com codigo) a correção. O item é o próximo das linhas TIPO I do inventário (travadas
 * na transação), na inclusão e quando a alteração troca o lançamento de inventário; senão o item fica. Devolve
 * { codigo, item }.
 */
async function gravarCorrecaoInventario({ codigo, inventario, produto, entSai, quantidade, data, unidade, itemUnid, fatorVal, fatorQtde }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const numeroInv = numero(inventario);
	if (!(numeroInv > 0)) throw new ErroEstoque(422, 'Inventário não informado para a correção do inventário SPED.');
	if (!(numero(produto) > 0)) throw new ErroEstoque(422, 'Produto não informado para a correção do inventário SPED.');
	if (!['E', 'S'].includes(entSai)) throw new ErroEstoque(422, 'Informe se a correção é de entrada ou de saída.');
	if (!(numero(quantidade) > 0)) throw new ErroEstoque(422, 'A quantidade da correção deve ser maior que zero.');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new ErroEstoque(422, 'Data da correção não informada.');
	const valores = {
		ENT_SAI: entSai, PRODUTO: numero(produto), QUANTIDADE: arred(quantidade, 7), DATA_MVTO: data,
		UNIDADE: String(unidade || '').slice(0, 6), ITEM_UNID: numero(itemUnid), FATOR_VAL: numero(fatorVal), FATOR_QTDE: numero(fatorQtde),
	};
	const proximoItem = async () => {
		const [p] = await amb.q(`SELECT COALESCE(MAX(ITEM), 0) + 1 proximo FROM ${amb.PRI}.mvto_produtos
			WHERE TIPO = 'I' AND CHAVE_MVTO = :inventario FOR UPDATE`, { inventario: numeroInv });
		return numero(p && p.proximo) || 1;
	};

	if (numero(codigo) > 0) {
		const [atual] = await amb.q(`SELECT CHAVE_MVTO chave, ITEM item, STATUS status FROM ${amb.PRI}.mvto_produtos
			WHERE CODIGO = :codigo AND TIPO = 'I' FOR UPDATE`, { codigo: numero(codigo) });
		if (!atual) throw new ErroEstoque(422, 'Este lançamento não existe mais (pode ter sido excluído por outro usuário).');
		if (atual.status === 'K') throw new ErroEstoque(409, 'Este lançamento já foi usado no bloco K do SPED e não pode ser alterado.');
		const item = numero(atual.chave) === numeroInv ? numero(atual.item) : await proximoItem();
		await amb.exec(`UPDATE ${amb.PRI}.mvto_produtos SET CHAVE_MVTO = :inventario, ITEM = :item,
			${COLUNAS_CORRECAO.map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo AND TIPO = 'I'`,
		{ ...valores, inventario: numeroInv, item, codigo: numero(codigo) });
		return { codigo: numero(codigo), item };
	}

	const item = await proximoItem();
	const novo = await amb.inserir(`INSERT INTO ${amb.PRI}.mvto_produtos (CHAVE_MVTO, ITEM, TIPO, STATUS, ${COLUNAS_CORRECAO.join(', ')})
		VALUES (:inventario, :item, 'I', 'A', ${COLUNAS_CORRECAO.map((c) => `:${c}`).join(', ')})`, { ...valores, inventario: numeroInv, item });
	return { codigo: numero(novo), item };
}

/** Exclui as correções (CODIGO de linhas TIPO 'I'). Devolve quantas linhas apagou. */
async function apagarCorrecoesInventario({ codigos = [] }, opcoes = {}) {
	const amb = ambiente(opcoes);
	const lista = [...new Set(codigos.map(numero).filter((c) => c > 0))];
	if (!lista.length) return 0;
	const [r] = await amb.exec(`DELETE FROM ${amb.PRI}.mvto_produtos WHERE TIPO = 'I' AND CODIGO IN (:codigos)`, { codigos: lista });
	return numero(r && r.affectedRows);
}

/*
 * CORRETOR DE ESTOQUE (Compras > Estoque > Corretor de estoque, desktop u_cadastroCorretorEstoque.pas).
 * As duas operações abaixo existem só para o corretor: ele alinha o saldo do setor e a soma dos movimentos quando
 * os dois divergem, e por isso uma grava movimento sem mexer no saldo e a outra grava saldo sem movimento.
 */

/**
 * Tipo "Considerar estoque atual": o saldo do setor está certo e falta movimento. Grava em mvto_produtos a linha
 * TIPO 'C' (CHAVE_MVTO = nº do corretor) com a diferença, SEM alterar prod_setor, como o desktop
 * (GravarMovtoProdutosCorrecao). dados = { corretor, item, produto, setor, entSai ('E' | 'S'), quantidade (na unidade
 * da linha do setor, > 0), unidade, itemUnid, fatorQtde, fatorVal, custoMedio, ultCusto, dia, hora, casasQtde }.
 * casasQtde: casas da quantidade gravada (na unidade base), DECIMAL_PROD_QTDE da empresa do setor como o desktop
 * (DEC_QTDE em GravarMovtoProdutosCorrecao); sem ela, 7.
 */
async function gravarMovimentoCorretor(dados, opcoes = {}) {
	const amb = ambiente(opcoes);
	const produto = numero(dados.produto);
	const setor = numero(dados.setor);
	const entSai = String(dados.entSai || '').toUpperCase();
	if (!(numero(dados.corretor) > 0)) throw new ErroEstoque(422, 'Corretor de estoque não informado para gravar o movimento.');
	if (!['E', 'S'].includes(entSai)) throw new ErroEstoque(422, `Movimento do corretor com entrada/saída inválida (${dados.entSai}).`);
	if (!(produto > 0) || !(setor > 0)) throw new ErroEstoque(422, 'Informe o produto e o setor do movimento do corretor.');
	if (!(numero(dados.quantidade) > 0)) throw new ErroEstoque(422, `Quantidade inválida no movimento do corretor (produto ${produto}).`);
	await exigirLog(amb);
	const linha = await travarLinha(amb, produto, setor);
	const fatorQtde = numero(dados.fatorQtde) || 1;
	const mov = {
		chave: dados.corretor, item: dados.item, tipo: 'C', produto, setor, quantidade: arred(dados.quantidade), unidade: dados.unidade,
		itemUnid: dados.itemUnid, fatorVal: dados.fatorVal, custoMedio: dados.custoMedio, ultCusto: dados.ultCusto, dia: dados.dia, hora: dados.hora,
		casasQtde: dados.casasQtde,
	};
	const codigo = await gravarMvto(amb, mov, entSai, fatorQtde);
	await registrarLog(amb, opcoes, {
		operacao: 'GRAVAR', documento: { tipo: 'CORRETOR', chave: dados.corretor, item: dados.item }, mvto: codigo, tipo: 'C', entSai,
		produto, setor, quantidade: mov.quantidade, fator: fatorQtde, qtdSetor: 0, antes: linha.estoque, depois: linha.estoque,
		observacao: 'corretor de estoque: movimento gravado sem alterar o saldo do setor',
	});
	return { codigo, saldo: linha.estoque };
}

/**
 * Tipos "Considerar movimentação" e "Balanço": o saldo do setor passa a ser o informado (na unidade da linha do
 * setor), SEM gravar movimento, como o desktop (UPDATE prod_setor no ConsiderarMOVIMENTACAO/ConsiderarBALANCO).
 * Fica no log de estoque (OPERACAO 'DEFINIR_SALDO'; o movimento acima usa 'GRAVAR': a coluna é ENUM e não
 * recebe valores novos sem alterar o banco de todos os clientes) e avisa as integrações. Não mexe nos lotes/séries do setor (como o desktop).
 * dados = { corretor, produto, setor, saldo, observacao }.
 */
async function corrigirSaldoCorretor(dados, opcoes = {}) {
	const amb = ambiente(opcoes);
	const produto = numero(dados.produto);
	const setor = numero(dados.setor);
	if (!(numero(dados.corretor) > 0)) throw new ErroEstoque(422, 'Corretor de estoque não informado para corrigir o saldo.');
	if (!(produto > 0) || !(setor > 0)) throw new ErroEstoque(422, 'Informe o produto e o setor do saldo a corrigir.');
	await exigirLog(amb);
	const linha = await travarLinha(amb, produto, setor);
	const saldo = arred(dados.saldo);
	const diferenca = arred(saldo - linha.estoque);
	if (diferenca === 0) return { diferenca: 0, saldoAntes: linha.estoque, saldoDepois: linha.estoque };
	const antes = linha.estoque;
	await aplicarNoSetor(amb, linha, diferenca);
	agendarAviso(amb, produto, setor, linha.codigo);
	await registrarLog(amb, opcoes, {
		operacao: 'DEFINIR_SALDO', documento: { tipo: 'CORRETOR', chave: dados.corretor }, mvto: null, tipo: 'C', entSai: diferenca > 0 ? 'E' : 'S',
		produto, setor, quantidade: Math.abs(diferenca), fator: 1, qtdSetor: diferenca, antes, depois: linha.estoque,
		observacao: dados.observacao || 'corretor de estoque: saldo do setor corrigido sem movimento',
	});
	return { diferenca, saldoAntes: antes, saldoDepois: linha.estoque };
}

/** Resposta padrão do erro da rotina (422/409) para os controllers; devolve true quando tratou. */
function responderErro(res, erro) {
	if (!(erro instanceof ErroEstoque)) return false;
	res.status(erro.status).json({ message: erro.message, problemas: erro.problemas });
	return true;
}

module.exports = {
	movimentar, movimentarVarios, estornar, estornarVarios, definirSaldo, converterUnidade, criarLinhasSetores,
	gravarSeparacaoFaturamento, zerarExpedicaoFaturamento, expedirSeparadoFaturamentos, devolverExpedidoItemFaturamento, expedirItemFaturamento, estornarExpedicaoItem, alterarCustoItemFaturamento, atualizarCustoProdutoNota, alterarDataFaturamento, atualizarFiscalItemFaturamento,
	gravarDiferencasInventario, apagarDiferencasInventario, gravarCorrecaoInventario, apagarCorrecoesInventario, gravarMovimentoCorretor, corrigirSaldoCorretor,
	reservarLotesMovint, apagarLotesMovint, apagarReservaLotesOrca, reservarLotesOrca, reservarLotesProducao, lotesPedidoCompra, separarLotesCompra, concluirLotesMontagem, estornarLotesMontagem, apagarLotesMontagem, travarLinhas, saldoParaSaida, gravarLotesEmpenho, quantidadeNoSetor, quantidadeLoteNoSetor, quantidadeDoEstorno, diferencaSetorPpcpLegado, ErroEstoque, responderErro, ESTORNO_FATURAMENTO,
};

/* ------------------------------------------------------------------ corretor de lotes/séries */

/*
 * Compras > Estoque > Corretor de lotes/séries (desktop _Shared/forms_cadastro/u_cadastroCorretorLotesSeries.pas;
 * decisões de 10/12/2026). Chamadas só por controllers/compra/corretor_lotes.js:
 *   corrigirSaldosLotes({ produto, linhas: [{ setor, loteSerie, saldo }] })   define o saldo do lote no setor (o saldo
 *       apurado pelos movimentos de lote em services/estoque/corretor_lotes.js); não mexe no saldo do produto nem grava
 *       movimento. Linha ausente de lote_serie_setor é criada com a unidade do setor.
 *   vincularLotesMovimento({ codigoMvto, lotes: [{ loteSerie, quantidade }] })   liga lotes já cadastrados a um movimento
 *       E/S gravado sem lote (mvto_lotes_series com o TIPO, o setor e o sentido do movimento) e aplica no saldo do lote
 *       no setor (decisão 8a), com as validações da rotina (lote do produto, soma = quantidade do movimento na unidade do
 *       documento, série = 1, série com saldo recusada na entrada, saldo do lote na saída).
 * O log de estoque registra cada correção como DEFINIR_SALDO com DOC_TIPO CORRETOR_LOTES e sem MVTO_CODIGO: o estorno de
 * um movimento continua seguindo o log da gravação original ou, sem ele, as linhas de mvto_lotes_series.
 */
const TIPOS_MVTO_COM_LOTE = ['A', 'B', 'E', 'F', 'P', 'PU', 'PP', 'PSD', 'PST', 'R', 'C', 'Q', 'T', 'J'];

async function corrigirSaldosLotes({ produto, linhas = [] }, opcoes = {}) {
	const amb = ambiente(opcoes);
	await exigirLog(amb);
	produto = numero(produto);
	if (!(produto > 0)) throw new ErroEstoque(422, 'Informe o produto dos lotes/séries a corrigir.');
	const lista = (linhas || []).map((l) => ({ setor: numero(l.setor), loteSerie: numero(l.loteSerie ?? l.lote_serie), saldo: arred(l.saldo) }))
		.sort((a, b) => a.setor - b.setor || a.loteSerie - b.loteSerie);
	if (!lista.length) throw new ErroEstoque(422, 'Nenhum lote/série para corrigir.');
	const ids = [...new Set(lista.map((l) => l.loteSerie))];
	const doProduto = new Set((await amb.q(`SELECT CODIGO FROM ${amb.PUB}.lotes_series WHERE CODIGO IN (:ids) AND PRODUTO = :produto`, { ids, produto }))
		.map((l) => numero(l.CODIGO)));
	const problemas = [];
	for (const l of lista) {
		if (!(l.setor > 0)) problemas.push(`Lote/série ${l.loteSerie}: informe o setor.`);
		else if (!doProduto.has(l.loteSerie)) problemas.push(`O lote/série ${l.loteSerie} não é do produto ${produto}.`);
	}
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ produto, motivo })));

	const corrigidos = [];
	const porSetor = new Map();
	for (const l of lista) {
		const [ls] = await amb.q(`SELECT CODIGO, ESTOQUE FROM ${amb.PRI}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE = :lote FOR UPDATE`, { setor: l.setor, lote: l.loteSerie });
		const antes = ls ? arred(ls.ESTOQUE) : 0;
		if (igual(antes, l.saldo)) continue;
		if (ls) {
			await amb.exec(`UPDATE ${amb.PRI}.lote_serie_setor SET ESTOQUE = :saldo WHERE CODIGO = :codigo`, { saldo: l.saldo, codigo: ls.CODIGO });
		} else {
			const [ps] = await amb.q(`SELECT ID_UNID_PROD FROM ${amb.PRI}.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor LIMIT 1`, { produto, setor: l.setor });
			await amb.exec(`INSERT INTO ${amb.PRI}.lote_serie_setor (SETOR, PRODUTO, LOTE_SERIE, ID_UNID_PROD, ESTOQUE)
				VALUES (:setor, :produto, :lote, :unid, :saldo)`, { setor: l.setor, produto, lote: l.loteSerie, unid: numero(ps && ps.ID_UNID_PROD), saldo: l.saldo });
		}
		const item = { setor: l.setor, lote_serie: l.loteSerie, antes, depois: l.saldo };
		corrigidos.push(item);
		if (!porSetor.has(l.setor)) porSetor.set(l.setor, []);
		porSetor.get(l.setor).push(item);
	}
	for (const [setor, itens] of porSetor) {
		const [ps] = await amb.q(`SELECT ESTOQUE FROM ${amb.PRI}.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor LIMIT 1`, { produto, setor });
		const saldo = numero(ps && ps.ESTOQUE);
		await registrarLog(amb, opcoes, {
			operacao: 'DEFINIR_SALDO', documento: { tipo: 'CORRETOR_LOTES', chave: produto }, tipo: '', entSai: '', produto, setor,
			quantidade: 0, qtdSetor: 0, antes: saldo, depois: saldo,
			lotes: itens.map((x) => ({ lote_serie: x.lote_serie, quantidade: arred(x.depois - x.antes), quantidade_setor: arred(x.depois - x.antes), antes: x.antes, depois: x.depois })),
			observacao: opcoes.observacao || 'corretor de lotes/séries: saldo do lote no setor pelos movimentos de lote',
		});
	}
	return corrigidos;
}

async function vincularLotesMovimento({ codigoMvto, lotes = [] }, opcoes = {}) {
	const amb = ambiente(opcoes);
	await exigirLog(amb);
	const codigo = numero(codigoMvto);
	const [m] = await amb.q(`SELECT CODIGO, CHAVE_MVTO, ITEM, TIPO, ENT_SAI, PRODUTO, SETOR, QUANTIDADE, FATOR_QTDE
		FROM ${amb.PRI}.mvto_produtos WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
	if (!m) throw new ErroEstoque(404, `O movimento ${codigo} não existe mais.`);
	const produto = numero(m.PRODUTO);
	const setor = numero(m.SETOR);
	const entSai = String(m.ENT_SAI || '').toUpperCase();
	const rotulo = `O movimento ${codigo}`;
	if (!['E', 'S'].includes(entSai)) throw new ErroEstoque(422, `${rotulo} não movimenta saldo (nem entrada nem saída): não leva lote/série.`);
	if (!TIPOS_MVTO_COM_LOTE.includes(String(m.TIPO || '').toUpperCase())) throw new ErroEstoque(422, `${rotulo} é de um tipo que não registra lote/série.`);
	if (!(setor > 0)) throw new ErroEstoque(422, `${rotulo} não tem setor: não é possível ligar lote/série.`);
	const [ja] = await amb.q(`SELECT COUNT(*) qtd FROM ${amb.PRI}.mvto_lotes_series WHERE CHAVE_MVTO = :chave AND ITEM = :item AND TIPO = :tipo AND ${FILTRO_PONTA}`,
		{ chave: m.CHAVE_MVTO, item: m.ITEM, tipo: m.TIPO, setor, entSai });
	if (numero(ja && ja.qtd) > 0) throw new ErroEstoque(409, `${rotulo} já tem lote/série ligado: atualize a lista.`);
	const [gravado] = await amb.q(`SELECT ID FROM ${amb.XLOG}.log_estoque WHERE MVTO_CODIGO = :codigo AND OPERACAO IN ('GRAVAR', 'DEFINIR_SALDO') LIMIT 1`, { codigo });
	if (gravado) throw new ErroEstoque(422, `${rotulo} foi gravado pelo MaestriaTech sem lote/série: estorne o documento e grave de novo informando os lotes.`);
	if (!(lotes || []).length || lotes.some((l) => !numero(l.loteSerie ?? l.lote_serie))) {
		throw new ErroEstoque(422, 'Escolha lotes/séries já cadastrados do produto para ligar ao movimento.');
	}

	const fatorQtde = numero(m.FATOR_QTDE) || 1;
	const quantidade = arred(Math.abs(numero(m.QUANTIDADE)) / fatorQtde);
	const linha = await travarLinha(amb, produto, setor);
	const [ps] = await amb.q(`SELECT ID_UNID_PROD FROM ${amb.PRI}.prod_setor WHERE CODIGO = :codigo`, { codigo: linha.codigo });
	const qSetor = quantidadeNoSetor({ quantidade, fatorMovimento: fatorQtde, entSai, linha: linha.calc });
	const mov = { lotes: lotes.map((l) => ({ loteSerie: numero(l.loteSerie ?? l.lote_serie), quantidade: numero(l.quantidade) })), quantidade, documento: { tipo: 'CORRETOR_LOTES', chave: codigo } };
	const preparo = await lotesServico.preparar(amb, { mov, entSai, produto, setor, quantidadeSetor: qSetor, opcoes: { ...opcoes, fluxo: 'o corretor de lotes/séries' } });
	if (!preparo) throw new ErroEstoque(422, `O produto ${produto} não controla lote/série (Cadastro de produtos > Estoque > Controla lote/série).`);
	const resumo = await aplicarLotes(amb, {
		produto, setor, linha, lotes: preparo.lotes, fatorMovimento: fatorQtde, sinal: entSai === 'E' ? 1 : -1,
		chave: m.CHAVE_MVTO, item: m.ITEM, tipo: m.TIPO, entSai, gravarMovimento: true, idUnidade: numero(ps && ps.ID_UNID_PROD),
	});
	await registrarLog(amb, opcoes, {
		operacao: 'DEFINIR_SALDO', documento: { tipo: 'CORRETOR_LOTES', chave: codigo, item: numero(m.ITEM) }, tipo: m.TIPO, entSai, produto, setor,
		quantidade, fator: fatorQtde, qtdSetor: 0, antes: linha.estoque, depois: linha.estoque, lotes: resumo,
		observacao: opcoes.observacao || `corretor de lotes/séries: lote/série ligado ao movimento ${codigo}`,
	});
	return { movimento: codigo, produto, setor, ent_sai: entSai, tipo: m.TIPO, quantidade, lotes: resumo, avisos: preparo.avisos };
}

module.exports.corrigirSaldosLotes = corrigirSaldosLotes;
module.exports.vincularLotesMovimento = vincularLotesMovimento;
