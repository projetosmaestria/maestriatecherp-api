var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var pdv = require('../../controllers/vendas/pdv');

/*
 * SAX PDV (frente de caixa do SAX Separação) pela API. Todas as rotas exigem login, a permissão 020.01 (Venda rápida >
 * Acessar) e a empresa liberada para o usuário. Headers: x-estacao (nome do computador, obrigatório: identifica a
 * estação) e x-versao-app. Erros: { codigo, message, ...dados }.
 */

router.get('/contexto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Contexto do SAX PDV para a empresa da estação (<code>empresa</code>): a estação desta máquina (null = ainda não configurada), a série pelo documento da estação (NFC-e ou não fiscal), a transação (a da estação ou a primeira de saída do terminal de caixa), o cliente padrão da empresa com a tabela e a forma, o vendedor inicial (VENDEDOR_PRINC) e se é obrigatório, os cartões ativos da empresa (com <code>exige_doc</code> quando a baixa pede o DOC/NSU do comprovante: DOC obrigatório da empresa ou cartão integrado à XKEY Conciliação), a conta do PIX, o caixa aberto do operador, os parâmetros da Venda rápida (incluir ao ler, multiplicador e máximo, descrição pela referência, separação automática, casas da quantidade), se a venda offline está ligada, as permissões 020 e 156 e os avisos do que falta configurar. Com a Nextop ativa na empresa, <code>nextop</code> traz o servidor, a porta, o caixa da Nextop (o da sessão aberta ou o da estação) e a espécie de cada forma de pagamento; sem ela, null.` */
	pdv.contexto(req, res);
});

router.get('/estacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Estações do SAX PDV da <code>empresa</code>. Exige 020.11 (Alterar Empresa/Filial) ou supervisor.` */
	pdv.estacoes(req, res);
});

router.get('/estacao/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Opções da configuração da estação na <code>empresa</code>: documentos, séries de NFC-e (modelo 65) e não fiscais, transações de saída ativas (as do terminal de caixa primeiro) e caixas. Exige 020.11 (Alterar Empresa/Filial) ou supervisor.` */
	pdv.opcoesEstacao(req, res);
});
router.put('/estacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Configura a estação desta máquina (x-estacao) na empresa. Corpo: <code>{ empresa, descricao, documento (NFCE ou NAO_FISCAL), serie_nfce, serie_nao_fiscal, transacao, caixa, venda_offline, ativa }</code>. A série de NFC-e precisa ser do modelo 65, da empresa e única por estação; a não fiscal não pode ser NF-e nem NFC-e; a transação, de saída e ativa; o caixa, uma conta do tipo caixa da empresa. Exige 020.11 ou supervisor. 422 com a lista dos problemas. <code>nextop_caixa</code> (1 a 999): o caixa desta estação no monitoramento da Nextop, sugerido na abertura do caixa.` */
	pdv.configurarEstacao(req, res);
});

router.get('/produto/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Produto pelo código lido (aceita o multiplicador <code>N*código</code>): referência da grade (código de barras), embalagem (código de barras da unidade), código do fabricante, código interno, original ou outro código e, por último, etiqueta de balança (EAN-13: 7 dígitos do código do fabricante + valor em centavos; quantidade = valor ÷ preço, 3 casas). Devolve <code>{ via, produto, quantidade, multiplicado, total_etiqueta }</code> com o preço do serviço único para o <code>cliente</code> (padrão: o da empresa), a unidade, o estoque do setor da transação e se é de balança; o código de mais de um produto devolve <code>{ via: 'varios', produtos }</code>. 404 nao_encontrado.` */
	pdv.produtoPorCodigo(req, res);
});

router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Busca por nome ou código do fabricante (<code>busca</code>, palavras em qualquer ordem), produtos ativos, até 30, com o preço para o <code>cliente</code>. Com <code>codigos</code> (códigos internos separados por vírgula, até 500), devolve esses produtos com o preço para o cliente (a tela recalcula os itens quando o cliente muda). Com <code>unidades</code> (códigos das unidades do produto, até 500), devolve o produto de cada unidade com o preço dela (item vendido na embalagem); pode vir junto com <code>codigos</code>.` */
	pdv.buscarProdutos(req, res);
});

router.get('/carga', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Carga da venda offline (etapa 7a): os produtos ativos para a estação vender sem conexão, em páginas por código (<code>apos</code>, <code>quantos</code> até 2000; padrão 1000). Cada produto traz as unidades (sigla, fracionável, balança, código de barras da embalagem, preço para o cliente padrão da empresa), os outros códigos aceitos na leitura (original e outro código) e as referências da grade. <code>proximo</code> é o <code>apos</code> da próxima página (null na última). Na estação de NFC-e (etapa 7b), a primeira página traz <code>fiscal</code> (emitente, série com o último número, ambiente, endereços do QR Code e da consulta, responsável técnico e o prazo de transmissão; <code>disponivel: false</code> com o <code>motivo</code> quando falta algo) e cada produto traz <code>tributacao</code> pela transação da estação (NCM, CEST, CFOP, ICMS, PIS e COFINS) ou <code>{ erro }</code> quando ela não pode ser calculada sem conexão. 422 offline_desligado sem a venda offline na empresa e na estação.` */
	pdv.carga(req, res);
});

router.get('/clientes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Cliente da venda (F2): <code>busca</code> pelo CPF/CNPJ, pelo código ou pelo nome (palavras em qualquer ordem); só ativos, até 20, com a cidade, se está bloqueado e o <code>vendedor_inicial</code> da venda com esse cliente (parâmetro Vendedor principal; null = nenhum, o operador escolhe).` */
	pdv.buscarClientes(req, res);
});
router.get('/vendedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Vendedores ativos (código, nome e apelido) para trocar o vendedor da venda no SAX PDV. Gravar a venda com um vendedor diferente do inicial exige 020.13 (Permite alterar vendedor) ou a senha do supervisor, menos com o parâmetro Vendedor principal em "Escolher sempre".` */
	pdv.vendedores(req, res);
});

router.get('/garantia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Aviso de item em garantia: dos <code>produtos</code> (códigos separados por vírgula, até 200), os que têm garantia em meses no cadastro e que o <code>cliente</code> já comprou dentro do prazo (vendas não canceladas das empresas liberadas ao usuário). Devolve <code>avisos: [{ produto, descricao, meses, quantidade, unidade, mensagem }]</code>; vazio com o parâmetro da empresa "Avisar item em garantia" desligado ou com o cliente padrão da empresa. Só informa: não impede a venda.` */
	pdv.garantia(req, res);
});

router.get('/lotes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Lotes/séries do <code>produto</code> que podem ser vendidos na estação: os ativos com saldo no setor da transação do caixa, já sem o separado para pedidos de venda e ordens de produção, na ordem da validade (sem validade no fim). <code>unidade</code> é a unidade vendida (id): <code>saldo</code> vem nela e <code>fator_setor</code> diz quanto uma unidade vendida tira do setor. Devolve <code>{ exige, tipo_controle (L lote, S série, A lote e série), modo (TODOS lista com sugestão; ENTER só busca o digitado), fator_setor, lotes: [{ id, lote, serie, validade, vencido, dias_para_vencer, saldo }] }</code>; <code>exige: false</code> quando o produto não controla lote ou a transação não movimenta o estoque dele. A escolha vai em <code>itens[].lotes: [{ lote_serie_id, quantidade }]</code> de POST /pdv/vendas.` */
	pdv.lotes(req, res);
});

router.post('/autorizacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Senha do supervisor: <code>{ permissao, usuario, senha }</code>. Confere o login (tentativas, bloqueio) e a permissão de quem autoriza e devolve um token de 5 minutos, de uso único, preso à permissão, ao operador e à estação, para mandar em <code>autorizacoes</code> da venda. Vale para 020.02, 020.03, 020.04, 020.06, 020.07, 020.08, 020.12, 020.13, 020.14 e, no caixa, 156.01 (abrir/fechar), 156.04 (sangria) e 156.05 (suprimento); cancelar item (020.06) e cancelar a venda em andamento (020.07) não gravam nada: a autorização fica registrada e volta <code>usada: true</code>.` */
	pdv.autorizar(req, res);
});

router.post('/vendas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava a venda direto no faturamento (nota de saída com o perfil da Venda rápida), numa transação só: itens com o estoque, impostos, títulos, baixa dos títulos à vista no caixa aberto do operador (dinheiro com troco, PIX e cartões; "a prazo" pela forma do cliente), dados do consumidor da NFC-e (CPF/nome), autorizações usadas e o registro da venda da estação. Corpo: <code>{ empresa, chave (UUID da estação), cliente, cpf, nome, vendedor, itens: [{ produto, quantidade, valor_unitario, desconto, unidade_id, multiplicado, lotes: [{ lote_serie_id, quantidade }] }], desconto_geral, total, pagamentos: { dinheiro, pix (valor ou { valor, cobrancas: [id do POST /pdv/pix] }), cartoes: [{ cartao, valor, parcelas, doc, autorizacao }], prazo }, autorizacoes: [token], offline, vendida_em, caixa_sessao, nfce: { numero, chave, xml, dh_cont }, nfce_offline_ate }</code>. Na venda offline da estação de NFC-e, <code>nfce</code> é a NFC-e emitida em contingência na estação (tpEmis 9, XML assinado): a API confere a chave, a série, o número, o ambiente, a assinatura presente e o total (422 nfce_contingencia_invalida), grava a nota com esse número (409 se já foi usado) como pendente de transmissão e a transmite à SEFAZ pelo SysNF (agendamento a cada 5 minutos, com <code>PDV_CONTINGENCIA_AGENDADO=S</code>). Na venda online, <code>nfce_offline_ate</code> é o último número usado em contingência na estação: a série passa a ele antes de numerar. Produto que controla lote/série exige <code>lotes</code> somando a quantidade do item (GET /pdv/lotes); lote inativo ou separado para um pedido ou ordem de produção é recusado (422 lote_indisponivel). A chave torna a gravação idempotente: a mesma venda de novo devolve a já gravada com <code>repetida: true</code>. Caixa obrigatório (422 caixa_fechado). Valor unitário diferente do preço exige 020.02, desconto 020.08, multiplicador conforme a empresa (020.12), preço abaixo do mínimo 020.03, venda bloqueada 020.04: sem a permissão, 403 precisa_autorizacao com a <code>permissao</code> para pedir a senha do supervisor. Total diferente do calculado: 409 total_diferente. As cobranças PIX informadas precisam estar pagas (ou confirmadas pelo operador), ser desta estação e não usadas, com a soma igual ao PIX da venda (422 pix_invalido / pix_valor_diferente); o PIX é baixado na conta da cobrança e a cobrança fica ligada à nota e ao título. Com a Nextop, <code>cupom_nextop</code> (reservado em POST /pdv/nextop/cupom) é ligado à nota; cupom que não confere não impede a venda e volta nos avisos.` */
	pdv.gravarVenda(req, res);
});

router.get('/vendas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Vendas do SAX PDV na <code>empresa</code>. <code>lista=caixa</code> (padrão): as da sessão de caixa aberta do operador, mais recentes primeiro (reimprimir e cancelar); <code>lista=pendentes</code>: as NFC-e desta estação ainda não autorizadas (não emitida, rejeitada ou pendente) dos últimos 30 dias. Cada venda traz número, série, total, situação, documento e a situação da NFC-e.` */
	pdv.vendas(req, res);
});

router.get('/vendas/:chave/cupom', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Dados do cupom impresso da venda (o SAX PDV monta o ESC/POS): emitente, itens, totais (com os tributos aproximados do XML), pagamentos e troco, consumidor, operador e estação; na NFC-e, chave, protocolo, data da autorização, QR Code e URL de consulta (do XML autorizado) e se é homologação ou contingência; e se a venda foi cancelada.` */
	pdv.cupom(req, res);
});

router.post('/vendas/:chave/nfce', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Tenta de novo a NFC-e da venda pelo SysNF: não emitida ou rejeitada é emitida; pendente é consultada na SEFAZ (nunca reenviada). Corpo opcional <code>{ cpf, nome }</code> corrige o consumidor, só enquanto a NFC-e não foi enviada (409 nfce_enviada). Devolve <code>nfce</code> com a situação (A autorizada, R rejeitada, P pendente, N não emitida...), a chave e o motivo.` */
	pdv.reemitirNfce(req, res);
});

router.post('/vendas/:chave/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Cancela o cupom (020.14 ou a senha do supervisor): <code>{ justificativa (15 a 255 caracteres), autorizacoes }</code>. Só vendas do caixa aberto do operador nesta estação. Confere antes (estorno das baixas, título recebido fora da venda, comissão paga: 409 cancelamento_bloqueado com os motivos); a NFC-e autorizada é cancelada na SEFAZ pelo SysNF; depois, numa transação, estorna as baixas da venda (o dinheiro sai do caixa), devolve o estoque (o item fica cancelado), apaga os títulos e as comissões não pagas e cancela o faturamento. Se o estorno falhar depois da SEFAZ, a venda fica "cancelando" (500 cancelamento_a_concluir) e repetir conclui. Devolve os cartões da venda para estornar na maquininha. Com a Nextop, a resposta traz <code>nextop { cupom, total }</code> para a estação mandar o cancelamento do cupom.` */
	pdv.cancelarVenda(req, res);
});

router.get('/caixa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Caixa do SAX PDV na <code>empresa</code>: o caixa configurado na estação desta máquina, a sessão aberta do operador (<code>da_estacao</code> diz se é a do caixa da estação) e as permissões 156.01 (abrir/fechar), 156.04 (sangria), 156.05 (suprimento) e 156.03 (ver saldos). Os <code>saldos</code> da sessão só voltam com a 156.03 (fechamento cego).` */
	pdv.situacaoCaixa(req, res);
});

router.get('/caixa/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Contas para a sangria, o suprimento e o fundo de troco: contas movimento ativas que não são caixa, liberadas ao operador (empresa e conta), as da <code>empresa</code> primeiro.` */
	pdv.contasCaixa(req, res);
});

router.post('/caixa/abrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Abre o caixa da estação para o operador. Corpo: <code>{ empresa, fundo_troco, conta, autorizacoes }</code>. O fundo de troco é opcional; com valor, lança um suprimento da <code>conta</code> escolhida para o caixa, com o plano das transferências (Parâmetros do sistema). Exige 156.01 e, com o fundo, 156.05; sem elas, 403 precisa_autorizacao com a <code>permissao</code> para pedir a senha do supervisor. 409 se o operador já tem outro caixa aberto. Com a Nextop ativa, <code>nextop_caixa</code> (ou o da estação) é obrigatório (422 <code>nextop_caixa</code>), vai para a sessão (mov_caixa.NEXTOP_ID) e a resposta traz <code>nextop { caixa, valor }</code> para a estação mandar a abertura.` */
	pdv.abrirCaixa(req, res);
});

router.post('/caixa/sangria', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Sangria: tira dinheiro do caixa aberto da estação para a <code>conta</code> escolhida. Corpo: <code>{ empresa, valor, conta, historico, autorizacoes }</code>. Exige 156.04 (ou a senha do supervisor). Limitada ao dinheiro do caixa: sem a 156.03 a recusa não mostra o saldo (422 sangria_acima_do_caixa). Os saldos depois da sangria só voltam com a 156.03.` */
	pdv.sangria(req, res);
});

router.post('/caixa/suprimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Suprimento: põe dinheiro da <code>conta</code> escolhida no caixa aberto da estação. Corpo: <code>{ empresa, valor, conta, historico, autorizacoes }</code>. Exige 156.05 (ou a senha do supervisor).` */
	pdv.suprimento(req, res);
});

router.post('/caixa/gaveta', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Registra no log que a gaveta do caixa desta estação foi aberta (na venda com dinheiro ou pelo menu do caixa). Corpo: <code>{ empresa, motivo }</code>. Não exige permissão além do acesso à Venda rápida.` */
	pdv.gaveta(req, res);
});

router.post('/pix', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Gera o QR Code do PIX da venda. Corpo: <code>{ empresa, valor, chave_venda }</code>. Com o tipo de recebimento da integração em Empresas > Parâmetros da empresa (Sicredi, Sicoob, Inter ou Itaú), cria a cobrança imediata no banco (<code>modo: DINAMICO</code>, vale 10 minutos, o banco confirma o pagamento); sem integração, ou com o banco fora do ar, monta o QR estático com a chave PIX da conta (<code>modo: ESTATICO</code>, o operador confirma) e devolve o motivo em <code>aviso</code>. Devolve <code>{ id, modo, txid, valor, copia_cola, situacao, expira_em, segundos_restantes, banco, conta, aviso }</code>. Exige o caixa da estação aberto. 422 pix_sem_qr sem chave nem integração; 502 pix_banco_recusou quando o banco recusa e a conta não tem chave.` */
	pdv.gerarPix(req, res);
});

router.get('/pix/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Situação do QR desta estação (<code>empresa</code> na query). A cobrança dinâmica ativa é consultada no banco (no máximo uma vez a cada 2 segundos): <code>situacao</code> ATIVA, CONCLUIDA (paga, com <code>e2eid</code>), CONFIRMADA_PELO_OPERADOR, CANCELADA, EXPIRADA; <code>paga</code> diz se pode concluir a venda. Erro do banco fica em <code>mensagem</code> sem mudar a situação.` */
	pdv.consultarPix(req, res);
});

router.post('/pix/:id/confirmar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `"Recebi o PIX" do QR estático: o operador confirma que o valor entrou (<code>{ empresa }</code>); grava CONFIRMADA_PELO_OPERADOR e o log do desktop com o operador, o valor e o txid. A cobrança dinâmica é confirmada pelo banco (422 pix_dinamico).` */
	pdv.confirmarPix(req, res);
});

router.post('/pix/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Cancela o QR (o cliente vai pagar de outro jeito; <code>{ empresa }</code>). A cobrança dinâmica é removida no banco; se o cliente já pagou, 409 pix_ja_pago com o PIX (conclua a venda com ele ou devolva pelo banco). PIX já usado numa venda: 409 pix_usado.` */
	pdv.cancelarPix(req, res);
});

router.post('/nextop/cupom', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Nextop (monitoramento do caixa com as câmeras): reserva o número do cupom da venda que começa, na série da estação e no mesmo sequencial do desktop (principal.cupom_nextop). Corpo: <code>{ empresa, quantidade }</code>. Com <code>quantidade</code> 1 (padrão) o cupom fica aberto na sessão de caixa do operador e os cupons que ele deixou abertos sem venda gravada voltam em <code>cancelar</code> (a estação manda o cancelamento da venda à Nextop) e ficam cancelados. Com 2 a 20, só reserva números para a venda sem conexão. Responde <code>{ serie, cupom, cupons, cancelar }</code>. 422 <code>nextop_desligada</code> sem a integração ativa na empresa (Integrações > Nextop). */
	pdv.reservarCupomNextop(req, res);
});

router.post('/nextop/cupom/:cupom/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Nextop: a venda do cupom foi cancelada antes de gravar (<code>{ empresa }</code>). Marca o cupom como cancelado e o tira dos abertos do operador. 404 se o cupom não é do operador; 409 <code>cupom_com_venda</code> se a venda já foi gravada (cancele o cupom pela lista de vendas). */
	pdv.cancelarCupomNextop(req, res);
});

router.post('/caixa/fechar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Fechamento cego do caixa da estação: o operador informa só o dinheiro contado (<code>{ empresa, dinheiro, autorizacoes }</code>), sem ver o saldo. Fecha a sessão (saldos gravados) e guarda o informado, o calculado e a diferença. O calculado e a diferença só voltam com a 156.03; o operador vê só "caixa fechado". Exige 156.01 (ou a senha do supervisor). 503 sem_script se a base não tem a tabela do fechamento. Com a Nextop ativa: 409 <code>nextop_cupom_aberto</code> (com <code>cupons</code>) se houver cupom aberto na sessão, como o desktop; a resposta traz <code>nextop { valor }</code> para o fechamento na Nextop.` */
	pdv.fecharCaixa(req, res);
});

module.exports = router;
