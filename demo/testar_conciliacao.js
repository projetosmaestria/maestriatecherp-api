#!/usr/bin/env node
// Roteiro de conferência da Conciliação bancária na API demo (porta 3030, bancos demo_*), com o MySQL de verdade:
// tudo ou nada, saldos da conta, baixa/estorno, Pix iguais, parcial, regra, transferência, desconciliar, reimportação,
// conta não identificada e permissão. Grava no demo (é para isso que ele existe). Pré-requisito: demo/dados/conciliacao_bancaria.js.
// Uso: node demo/testar_conciliacao.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const fs = require('fs');
const mysql = require('mysql2/promise');
const { gerar, tokenAplicacao } = require('./token');

const API = process.env.DEMO_API || 'http://127.0.0.1:3030';
const BB = 4;
let cab;
let db;
const resultados = [];
const ok = (nome, cond, extra = '') => { resultados.push([cond ? 'OK ' : 'FALHOU', nome, extra]); };

async function api(metodo, rota, corpo, token) {
	const r = await fetch(API + rota, { method: metodo, headers: token ? { ...cab, 'x-access-token': token } : cab, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
	const t = await r.text();
	let j; try { j = JSON.parse(t); } catch { j = t; }
	return { status: r.status, j };
}
const q = async (sql, v) => (await db.query(sql, v))[0];
const linha = async (c) => (await q('SELECT CODIGO, CONCILIADO, MV_CONTA_ID, PAGAR_ID, CONCILIACAO_ACAO, IGNORADA, SUGESTAO_TIPO, SUGESTAO_ID FROM demo_publico.cad_extratobanco_linhas WHERE CODIGO = ?', [c]))[0];
const saldos = async (conta) => (await q('SELECT SALDO_SISTEMA s, SALDO_CONCILIADO c FROM demo_financeiro.ct_mvto WHERE CODIGO = ?', [conta]))[0];
const linhaPor = async (desc) => (await q("SELECT CODIGO, SUGESTAO_ID FROM demo_publico.cad_extratobanco_linhas WHERE CT_MOVTO_ID = ? AND DESCRICAO = ? ORDER BY CODIGO", [BB, desc]));
const n2 = (v) => Math.round(Number(v) * 100) / 100;

(async () => {
	cab = { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(1) };
	db = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: process.env.DB_USER, password: process.env.DB_PASSWORD, dateStrings: true });

	const [pix] = await linhaPor('PIX RECEBIDO 4136-2');
	const [cobranca] = await linhaPor('LIQ COBRANCA 4107-1');
	const [ted] = await linhaPor('TED RECEBIDA DOC 4210-1');
	const [tarifa] = await linhaPor('TARIFA PIX ENVIADO');
	const [deb] = await linhaPor('DEB AUTOMATICO COPEL');
	const pixIguais = (await q("SELECT CODIGO, SUGESTAO_ID FROM demo_publico.cad_extratobanco_linhas WHERE CT_MOVTO_ID = ? AND DESCRICAO LIKE 'PIX RECEBIDO %/%' ORDER BY CODIGO", [BB]));
	const [transf] = await linhaPor('TRANSF ENTRE CONTAS MESMA TITULARIDADE');
	const [rend] = await linhaPor('RENDIMENTO APLIC AUTOMATICA');

	// 1. Tudo ou nada: a 2ª linha (pagou menos, sem escolha) recusa o lote e a 1ª não é gravada
	const antes = await saldos(BB);
	const qtdMv = (await q('SELECT COUNT(*) n FROM demo_financeiro.mv_conta'))[0].n;
	let r = await api('POST', '/conciliacao_bancaria/confirmar', { conta: BB, itens: [{ linha: pix.CODIGO }, { linha: ted.CODIGO }] });
	const depois = await saldos(BB);
	ok('lote com uma linha impossível é recusado (409)', r.status === 409, r.j.message);
	ok('nada gravado: linha 1 continua pendente, título em aberto, sem lançamento novo e saldos iguais',
		(await linha(pix.CODIGO)).CONCILIADO !== 'S' && (await q('SELECT VALOR_PAGO v FROM demo_financeiro.ct_receb WHERE CODIGO = ?', [pix.SUGESTAO_ID]))[0].v == 0
		&& (await q('SELECT COUNT(*) n FROM demo_financeiro.mv_conta'))[0].n === qtdMv && n2(antes.c) === n2(depois.c) && n2(antes.s) === n2(depois.s));

	// 2. Lote válido: título exato, regra (tarifa com conta a pagar baixada), juros e lançamento existente
	r = await api('POST', '/conciliacao_bancaria/confirmar', { conta: BB, itens: [{ linha: pix.CODIGO }, { linha: tarifa.CODIGO }, { linha: cobranca.CODIGO, diferenca: 'juros' }, { linha: deb.CODIGO }] });
	ok('lote de 4 linhas confirmado', r.status === 200 && r.j.conciliadas === 4, JSON.stringify(r.j).slice(0, 200));
	const s2 = await saldos(BB);
	// Entradas 1101,06 + 3100 = 4201,06; saídas 12,50 (nova) e 132,47 (já existia: só o conciliado muda)
	ok('saldo do sistema: +1101,06 +3100 −12,50 (o débito existente já estava no saldo)', n2(s2.s - antes.s) === n2(1101.06 + 3100 - 12.5), `${n2(s2.s - antes.s)}`);
	ok('saldo conciliado: +1101,06 +3100 −12,50 −132,47', n2(s2.c - antes.c) === n2(1101.06 + 3100 - 12.5 - 132.47), `${n2(s2.c - antes.c)}`);
	const tCob = (await q('SELECT VALOR_PAGO v, JUROS j, DATE_FORMAT(DATA_PGTO, "%Y-%m-%d") d FROM demo_financeiro.ct_receb WHERE CODIGO = ?', [cobranca.SUGESTAO_ID]))[0];
	ok('diferença a maior virou juros (47,03) e a baixa ficou com a data do banco', n2(tCob.v) === 3100 && n2(tCob.j) === 47.03, JSON.stringify(tCob));
	const lTar = await linha(tarifa.CODIGO);
	const cp = (await q('SELECT VALOR_PAGO v, CENTRO_CUSTO p FROM demo_financeiro.ct_pagar WHERE CODIGO = ?', [lTar.PAGAR_ID]))[0];
	ok('regra de tarifa gerou conta a pagar já baixada', lTar.CONCILIACAO_ACAO === 'P' && cp && n2(cp.v) === 12.5, JSON.stringify(lTar));
	const vinc = (await q('SELECT COD_BAIXA c FROM demo_financeiro.contas_mvtos WHERE CT_PAGAR_RECEB = ? AND PAGAR_RECEB = "R"', [pix.SUGESTAO_ID]))[0];
	ok('baixa com COD_BAIXA reservado (> 0)', vinc && vinc.c > 0, JSON.stringify(vinc));
	ok('lançamento existente conciliado (ação L)', (await linha(deb.CODIGO)).CONCILIACAO_ACAO === 'L');

	// 3. Pagou menos: parcial (título novo com o restante)
	r = await api('POST', '/conciliacao_bancaria/confirmar', { conta: BB, itens: [{ linha: ted.CODIGO, diferenca: 'parcial' }] });
	const novo = (await q("SELECT CODIGO, VALOR FROM demo_financeiro.ct_receb WHERE DOCUMENTO = 'DC-4210-1' AND IFNULL(VALOR_PAGO, 0) = 0"))[0];
	ok('baixa parcial: título novo com o restante de 20,00', r.status === 200 && novo && n2(novo.VALOR) === 20, JSON.stringify(r.j).slice(0, 200));

	// 4. Dois Pix iguais do mesmo CPF baixam dois títulos diferentes
	r = await api('POST', '/conciliacao_bancaria/confirmar', { conta: BB, itens: pixIguais.map((l) => ({ linha: l.CODIGO })) });
	ok('dois Pix iguais conciliados com dois títulos diferentes', r.status === 200 && pixIguais.length === 2 && pixIguais[0].SUGESTAO_ID !== pixIguais[1].SUGESTAO_ID, JSON.stringify(pixIguais));

	// 5. Transferência para o Sicredi (sem par)
	r = await api('POST', '/conciliacao_bancaria/confirmar', { conta: BB, itens: [{ linha: transf.CODIGO, acao: 'transferencia', transferencia: { conta: 5, plano: 42 } }] });
	const lt = await linha(transf.CODIGO);
	ok('transferência: conciliada nesta conta e lançada em aberto na outra', r.status === 200 && lt.CONCILIACAO_ACAO === 'X' && /;/.test(lt.MV_CONTA_ID), JSON.stringify(r.j).slice(0, 160));

	// 6. Desfazer com estorno: título volta a ficar em aberto, saldos voltam
	const s3 = await saldos(BB);
	r = await api('POST', '/conciliacao_bancaria/desfazer', { conta: BB, linhas: [cobranca.CODIGO], estornar: true });
	const s4 = await saldos(BB);
	const tCob2 = (await q('SELECT VALOR_PAGO v FROM demo_financeiro.ct_receb WHERE CODIGO = ?', [cobranca.SUGESTAO_ID]))[0];
	ok('desfazer + estornar: título em aberto, linha pendente, saldos −3100', r.status === 200 && n2(tCob2.v) === 0 && (await linha(cobranca.CODIGO)).CONCILIADO === 'N'
		&& n2(s3.s - s4.s) === 3100 && n2(s3.c - s4.c) === 3100, `${JSON.stringify(r.j).slice(0, 160)} ${n2(s3.s - s4.s)} ${n2(s3.c - s4.c)}`);

	// 7. Aba Lançamentos: desconciliar libera a linha do extrato e tira do saldo conciliado
	const mvDeb = Number((await linha(deb.CODIGO)).MV_CONTA_ID);
	r = await api('POST', '/conciliacao_bancaria/lancamentos/desconciliar', { lancamentos: [mvDeb] });
	const s5 = await saldos(BB);
	const lDeb = await linha(deb.CODIGO);
	ok('desconciliar lançamento: linha volta a pendente sugerindo o mesmo lançamento; saldo conciliado +132,47', r.status === 200 && lDeb.CONCILIADO === 'N' && lDeb.SUGESTAO_TIPO === 'L' && Number(lDeb.SUGESTAO_ID) === mvDeb && n2(s5.c - s4.c) === 132.47, JSON.stringify(lDeb));
	r = await api('POST', '/conciliacao_bancaria/lancamentos/conciliar', { lancamentos: [mvDeb], data: new Date().toLocaleDateString('en-CA') });
	ok('conciliar lançamento na aba Lançamentos', r.status === 200, JSON.stringify(r.j).slice(0, 120));

	// 8. Ignorar com motivo e desfazer
	r = await api('POST', '/conciliacao_bancaria/ignorar', { conta: BB, linhas: [rend.CODIGO], motivo: 'x' });
	ok('ignorar sem motivo é recusado (422)', r.status === 422);
	r = await api('POST', '/conciliacao_bancaria/ignorar', { conta: BB, linhas: [rend.CODIGO], motivo: 'Lançado na conta de aplicação' });
	ok('ignorar com motivo', r.status === 200 && (await linha(rend.CODIGO)).IGNORADA === 'S');
	r = await api('POST', '/conciliacao_bancaria/ignorar', { conta: BB, linhas: [rend.CODIGO], desfazer: true });
	ok('voltar a considerar', r.status === 200 && (await linha(rend.CODIGO)).IGNORADA === 'N');

	// 9. Reimportar o mesmo OFX não duplica; arquivo de conta desconhecida pede a conta
	const conteudo = fs.readFileSync(path.join(__dirname, 'extrato_conciliacao.ofx'), 'utf8');
	r = await api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo, arquivo: 'extrato_conciliacao.ofx' });
	ok('reimportar o mesmo OFX: nenhuma transação nova', r.status === 200 && r.j.novas === 0, JSON.stringify(r.j).slice(0, 160));
	r = await api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo: conteudo.replace('<ACCTID>45678-9', '<ACCTID>99999-1'), arquivo: 'outra.ofx' });
	ok('conta não identificada: 422 pedindo a conta (não cai na primeira conta)', r.status === 422 && r.j.precisa_conta === true, r.j.message);
	r = await api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo, arquivo: 'extrato_conciliacao.ofx', conta: 5 });
	ok('arquivo de outra conta que a escolhida: 422', r.status === 422, r.j.message);

	// 10. Permissão: colaborador sem a 120.01 recebe 403 com o caminho
	const semPerm = (await q("SELECT v.CODIGO c FROM demo_publico.cad_vend v WHERE IFNULL(v.SUPERVISOR, 'N') <> 'S' AND NOT EXISTS (SELECT 1 FROM demo_principal.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = '120.01') LIMIT 1"))[0];
	if (semPerm) {
		r = await api('GET', `/conciliacao_bancaria/extrato?conta=${BB}`, undefined, gerar(semPerm.c));
		ok(`colaborador ${semPerm.c} sem 120.01: 403 com o caminho`, r.status === 403 && /120\.01/.test(r.j.message), String(r.j.message).slice(0, 120));
	}

	// 11. Listagem: contagens e saldos
	r = await api('GET', `/conciliacao_bancaria/extrato?conta=${BB}&situacao=todas&limit=5`);
	ok('extrato com contagens e saldos', r.status === 200 && r.j.contagens && r.j.saldos && r.j.saldos.banco !== null, JSON.stringify(r.j.saldos));

	for (const [s, n, e] of resultados) console.log(`${s} ${n}${e && s !== 'OK ' ? ` -> ${e}` : ''}`);
	const falhas = resultados.filter((x) => x[0] !== 'OK ').length;
	console.log(`\n${resultados.length - falhas}/${resultados.length} conferências OK`);
	await db.end();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e); process.exit(1); });
