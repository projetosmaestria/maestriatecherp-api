/*
 * Catálogo dos parâmetros do SAX desktop exibidos em Parâmetros > Parâmetros do sistema (SAX Web), por assunto.
 * Cada assunto tem os parâmetros "para todas as empresas" (sistema: principal.parametros, uma linha) e "por
 * empresa" (empresa: principal.empresas, uma linha por filial). Cada parâmetro: coluna do banco, tipo
 * (sn | lista | numero | moeda | texto; sn com "valores" quando o desktop grava outro texto para Sim/Não, como
 * 'True'/'False'), opções/limites, rótulo e a explicação de para que serve e onde age.
 *
 * Ao criar ou refazer uma tela, inclua aqui os parâmetros que o desktop lê nela (ver CLAUDE.md,
 * "Parâmetros que a tela usa"). As regras da tela leem os valores com sistema()/empresaDoLogin()
 * de utils/parametros_cliente.js.
 */

const SN = { tipo: 'sn' };
const CLIENTES_SISTEMA = {
	TIPO_PESSOA_NOVO_CADASTRO: { tipo: 'lista', opcoes: { J: 'Jurídica', F: 'Física' }, rotulo: 'Tipo de pessoa do cliente novo', ajuda: 'Tipo de pessoa que já vem marcado no cadastro de um cliente novo. Se a atividade da empresa for distribuidora ou indústria, o cliente novo começa sempre como pessoa jurídica.' },
	EXIGIR_VEND: { ...SN, rotulo: 'Exigir vendedor no cadastro', ajuda: 'O cliente só é gravado com um vendedor informado.' },
	OBRIGAR_REDE_GRUPO: { ...SN, rotulo: 'Exigir rede/grupo no cadastro', ajuda: 'O cliente só é gravado com uma rede/grupo informada.' },
	OBRIGAR_TABELA_PRECO: { ...SN, rotulo: 'Exigir tabela de preço no cadastro', ajuda: 'O cliente só é gravado com pelo menos uma tabela de preço vinculada (as tabelas que ele pode usar nas vendas).' },
	CAD_CLIENTE_CONSUMIDOR_FINAL: { ...SN, rotulo: 'Cliente novo já vem como consumidor final', ajuda: 'No cadastro de um cliente novo, o campo "Consumidor final" já vem marcado como Sim. Ajuda empresas que vendem principalmente para pessoas físicas.' },
	VINCULA_VENDEDOR_CLIENTE: { ...SN, rotulo: 'Vendedor que cadastra fica como vendedor do cliente', ajuda: 'Quando um vendedor cadastra um cliente novo, ele já vem preenchido como o vendedor do cliente.' },
	ALTERACAO_DINAMICA_VENDEDOR: { ...SN, rotulo: 'Trocar o vendedor de toda a rede/grupo', ajuda: 'Ao trocar o vendedor de um cliente que pertence a uma rede/grupo, o sistema pergunta se deve trocar também o vendedor dos outros clientes da mesma rede/grupo. No SAX Web vale no cadastro de clientes (só pergunta quando há outros clientes na rede/grupo com outro vendedor) e em Clientes > Alterações dinâmicas (a prévia mostra os clientes da mesma rede/grupo fora da seleção e oferece incluí-los). Com "Não", a troca vale só para os clientes escolhidos. Na alteração dinâmica do SAX desktop a pergunta aparece sempre, independente deste parâmetro.' },
	PRAZO_DIAS_COMPRA_CLIENTE_ATIVO: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Prazo (dias) para considerar o cliente ativo', ajuda: 'Na listagem de clientes do desktop, destaca como ativos os clientes que compraram, foram cadastrados ou recadastrados dentro deste número de dias. Zero desliga o destaque. No Dashboard da Gestão de Vendas (SAX desktop e SAX Web), divide a carteira do vendedor: ativos são os clientes com a última compra dentro deste número de dias (e os da mesma rede/grupo de um deles), inativos os que já compraram antes disso e os demais aparecem em "Nunca compraram".' },
	DESTACAR_CLIENTES: { tipo: 'lista', opcoes: { COLUNA: 'Em uma coluna', LINHA: 'Na linha inteira' }, rotulo: 'Forma de destacar os clientes na listagem', ajuda: 'Como a listagem de clientes do desktop mostra o destaque dos clientes ativos: só em uma coluna colorida ou colorindo a linha inteira.' },
	NUMERO_CLIENTES_LISTADOS: { tipo: 'numero', min: 0, max: 100000, rotulo: 'Número de clientes listados na consulta', ajuda: 'Quantos clientes a consulta de clientes do desktop carrega por vez. O SAX Web pagina a listagem e não usa este número.' },
	BUSCAR_CLIENTES_MESMA_REDEGRUPO: { ...SN, rotulo: 'Mostrar clientes da mesma rede/grupo na pesquisa', ajuda: 'Na pesquisa de clientes das vendas do desktop, mostra também os outros clientes da mesma rede/grupo do cliente encontrado.' },
	ATUALIZA_DATA_COMPRA_REDE_GRUPO: { ...SN, rotulo: 'Atualizar a última compra de toda a rede/grupo', ajuda: 'Quando um cliente de uma rede/grupo compra, a data da última compra é atualizada em todos os clientes da mesma rede/grupo.' },
	PRAZO_DIAS_ULTIMO_CONTATO: { tipo: 'numero', min: 0, max: 999, rotulo: 'Prazo (dias) para o último contato', ajuda: 'Gestão de vendas do desktop: clientes sem contato registrado há mais que este número de dias aparecem para novo contato. Zero desliga.' },
	DIAS_ATUALIZA_CAD_CLIE: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Dias para pedir a atualização do cadastro do cliente', ajuda: 'Dashboard da Gestão de Vendas (SAX desktop e SAX Web): o cliente da carteira com títulos vencidos em aberto e cadastro sem atualização (recadastro) há mais que este número de dias é marcado para o vendedor atualizar o telefone e o e-mail. O SAX desktop mostra uma mensagem para cada cliente; o SAX Web mostra um selo na linha e a contagem no resumo. Zero desliga o aviso.' },
	ALTERACAO_AUTOMATICA_VENDEDOR: { ...SN, rotulo: 'Trocar automaticamente o vendedor dos clientes sem compra', ajuda: 'Rotina do SAX desktop (executada no horário abaixo): o cliente que fica sem comprar e sem troca de vendedor pelo número de dias abaixo passa para o vendedor indicado, com registro no histórico de vendedores do cliente. Em rede/grupo vale o cliente da rede que comprou mais recentemente. Não vale para os vendedores marcados para não trocar automaticamente no cadastro do colaborador. O Dashboard da Gestão de Vendas (SAX desktop e SAX Web) lista os clientes que vão trocar em até 15 dias.' },
	ALTERACAO_AUTOMATICA_VEND_DIAS: { tipo: 'numero', min: 0, max: 999, rotulo: 'Dias sem compra para trocar o vendedor', ajuda: 'Quantos dias sem compra e sem troca de vendedor para a troca automática passar o cliente para o vendedor indicado. Zero desliga a troca.' },
	ALTERACAO_AUTOMATIC_VENDEDOR_ID: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Vendedor que recebe os clientes na troca automática', ajuda: 'Código do colaborador que passa a ser o vendedor dos clientes trocados automaticamente (Cadastros > Colaboradores).' },
	HORA_ALTERACAO_AUTOMAT_VENDEDOR: { tipo: 'texto', max: 8, rotulo: 'Horário da troca automática de vendedor', ajuda: 'Hora do dia (hh:mm:ss) em que o SAX desktop executa a troca automática de vendedor dos clientes.' },
	MESES_CLIENTE_COMPRARAM_PRODUTO: { tipo: 'numero', min: 0, max: 120, rotulo: 'Meses na consulta "clientes que compraram o produto"', ajuda: 'Quantos meses para trás a consulta de clientes que compraram um produto considera.' },
	EXIBIR_ANIVER: { ...SN, rotulo: 'Exibir aniversariantes do dia', ajuda: 'Previsto para avisar os aniversariantes do dia ao entrar no sistema. Hoje não tem efeito: nem o SAX desktop nem o SAX Web leem este parâmetro. A consulta de aniversariantes fica em Clientes > Aniversariantes (no desktop, Utilitários > Aniversariantes).' },
	// Produtos que o cliente possui (CadProdClie.pas; no SAX Web, card do cadastro de clientes)
	PRODUTO_CLIENTE_ORDEM_SERVICO: { tipo: 'lista', opcoes: { PRODUTO: 'Produto do cadastro de produtos', MAQUINA: 'Máquina e marca' }, rotulo: 'Produtos que o cliente possui ligados a', ajuda: 'No cadastro dos produtos que o cliente possui (SAX desktop e SAX Web), define se cada item é ligado a um produto do cadastro (produto similar) ou a uma máquina do PPCP e a uma marca, como nas ordens de serviço de oficina.' },
	MODELO_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: modelo obrigatório', ajuda: 'O produto que o cliente possui só é gravado com o modelo preenchido (SAX desktop e SAX Web).' },
	VOLTAGEM_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: voltagem obrigatória', ajuda: 'O produto que o cliente possui só é gravado com a voltagem preenchida (SAX desktop e SAX Web).' },
	COR_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: cor obrigatória', ajuda: 'O produto que o cliente possui só é gravado com a cor preenchida (SAX desktop e SAX Web).' },
	ACESSORIO_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: acessório obrigatório', ajuda: 'O produto que o cliente possui só é gravado com o acessório preenchido (SAX desktop e SAX Web).' },
	OBSCLIENTE_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: observação do cliente obrigatória', ajuda: 'O produto que o cliente possui só é gravado com a observação do cliente preenchida (SAX desktop e SAX Web).' },
	OBSOFICINA_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: observação da oficina obrigatória', ajuda: 'O produto que o cliente possui só é gravado com a observação da oficina preenchida (SAX desktop e SAX Web).' },
	DEFEITO_PRODCLIE_OBRIGATORIO: { ...SN, rotulo: 'Produto que o cliente possui: defeito obrigatório', ajuda: 'O produto que o cliente possui só é gravado com o defeito preenchido (SAX desktop e SAX Web).' },
};
const CLIENTES_EMPRESA = {
	RG_CLIENTE_OBRIGATORIO: { ...SN, rotulo: 'RG / inscrição estadual obrigatório', ajuda: 'O cliente só é gravado com o RG (pessoa física) ou a inscrição estadual (pessoa jurídica; "ISENTO" vale) preenchido.' },
	ENDERECO_CLIENTE_OBRIGATORIO: { ...SN, rotulo: 'Endereço completo obrigatório', ajuda: 'O cliente só é gravado com CEP, número, cidade, UF, país, código IBGE da cidade e telefone preenchidos. Os números dos endereços de cobrança e entrega, quando informados, também são conferidos. Necessário para emitir NF-e.' },
	CPF_REPETIDO: { ...SN, rotulo: 'Permitir CPF/CNPJ repetido', ajuda: 'Vale para clientes e fornecedores: permite cadastrar mais de um com o mesmo CPF/CNPJ (por exemplo, filiais com inscrições estaduais diferentes). Com "Não", o cadastro é recusado e mostra o registro que já tem o documento.' },
	LIMITE_CREDITO: { tipo: 'moeda', min: 0, max: 99999999.99, rotulo: 'Limite de crédito padrão do cliente novo', ajuda: 'Valor que já vem preenchido no limite de crédito de um cliente novo. Zero deixa o cliente sem limite definido.' },
};
const FORNECEDORES_SISTEMA = {
	FORNECEDOR_COLABORADOR: { tipo: 'lista', opcoes: { B: 'Bloquear os fornecedores da lista', L: 'Liberar só os fornecedores da lista' }, rotulo: 'Lista de fornecedores do colaborador', ajuda: 'Como a lista de fornecedores de cada colaborador (cadastrada no SAX desktop em Colaboradores > Lista de fornecedores) age: "Bloquear" esconde do colaborador os fornecedores da lista; "Liberar" mostra só os da lista. Vale para a listagem e as buscas de fornecedores, contas a pagar, notas de entrada e compras. Supervisores veem todos.' },
	COD_PROD_COMPRA: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Nº do fabricante', 2: 'Nº original', 3: 'Outro código' }, rotulo: 'Código do produto nas consultas de compras', ajuda: 'Código mostrado ao lado do produto nas consultas de compras, como "Produtos comprados" do fornecedor.' },
};

const SO_DESKTOP = ' (Só no SAX desktop: a tela do SAX Web não tem este campo.)';
const PRODUTOS_SISTEMA = {
	CODIGO_BARRA_REPETIDO: { ...SN, rotulo: 'Permitir código de barras repetido', ajuda: 'Com "Sim", ao gravar um produto com um código de barras que outro produto já usa, o sistema avisa e pergunta se deve gravar assim mesmo. Com "Não", a gravação é recusada.' },
	CONTR_LOTE_SERIE: { tipo: 'lista', opcoes: { L: 'Por lote', S: 'Por série', A: 'Por lote e série' }, rotulo: 'Controle de lote/série', ajuda: 'Como os produtos marcados com "Controla lote/série" são controlados. No controle por série, o produto só pode ter uma unidade de medida e ela não pode ser fracionável; na produção do desktop, cada série corresponde a uma unidade. Nas notas do SAX Web e do desktop, o produto que controla pede a distribuição da quantidade em lotes (por lote), em séries (uma unidade por série) ou em lotes e séries. No cadastro de produtos (desktop e SAX Web), a marca "Controla lote/série" só muda com o estoque do produto zerado e fora da grade, e só é desligada enquanto o produto não tem lote ou série cadastrado.' },
	CHARCASE_PROD: { tipo: 'lista', opcoes: { N: 'Como digitado', U: 'Só maiúsculas' }, rotulo: 'Descrição do produto em maiúsculas', ajuda: 'No SAX desktop, "Só maiúsculas" converte a descrição do produto para letras maiúsculas ao digitar. O SAX Web grava a descrição como o usuário digitou, em maiúsculas e minúsculas.' },
	EXIGIR_ESTQ_MIN: { ...SN, rotulo: 'Destacar o estoque mínimo no cadastro', ajuda: 'No cadastro de produtos do SAX desktop, o campo de estoque mínimo aparece em destaque para lembrar de preenchê-lo (não impede a gravação). Na prévia do produto no SAX Web, o estoque abaixo do mínimo aparece em alerta.' },
	EXIGIR_NIVEL: { ...SN, rotulo: 'Exigir o nível do produto', ajuda: 'O nível (de margem) é sempre obrigatório no cadastro de produtos. Com "Não", o produto novo já vem com o primeiro nível ativo (em ordem alfabética, normalmente "A"); com "Sim", vem sem nível e o usuário precisa escolher. Vale no SAX desktop e no cadastro de produtos do SAX Web.' },
	MPT_PADRAO: { ...SN, rotulo: 'Produto novo movimenta M.P.T.', ajuda: 'Valor inicial do campo "Movimenta M.P.T. (mercadoria em poder de terceiros)" de um produto novo e de uma grade nova. Vale no SAX desktop e nos cadastros de produtos e de grades do SAX Web.' },
	OBRIGATORIO_FCI_PRODUTO: { ...SN, rotulo: 'FCI obrigatório para produto importado', ajuda: `Exige o número da FCI nos produtos com origem 3, 5 ou 8 (conteúdo de importação).${SO_DESKTOP}` },
	GERA_CODBARRAS_UNDPROD_AUT: { ...SN, rotulo: 'Gerar código de barras da unidade automaticamente', ajuda: `Ao informar o fator de uma unidade de medida, o código de barras dela é montado como 990 + código do produto (ou da grade, com 5 dígitos) + quantidade. Vale no SAX desktop e nas grades do SAX Web (no SAX Web, só para as unidades da grade gravadas sem código de barras); o cadastro de produtos do SAX Web não gera o código.` },
	QTDE_CARAC_BAR: { tipo: 'numero', min: 0, max: 20, rotulo: 'Tamanho do código de barras gerado', ajuda: 'Quantidade de caracteres do código de barras gerado automaticamente para a unidade (parâmetro acima): os 990 e o código da grade ocupam 8 e a quantidade preenche o restante, com zeros à esquerda. Vale no SAX desktop e nas grades do SAX Web.' },
	CONS_CODBARRAS_PESQ_PROD: { ...SN, rotulo: 'Pesquisar também pelo código de barras', ajuda: 'Na pesquisa de produtos do SAX desktop, procura também pelo código de barras. No SAX Web a busca sempre inclui o código de barras.' },
	DESCRICAO_IDENTIFICACAO_1: { tipo: 'texto', max: 20, rotulo: 'Nome do campo "Identificação 1" do produto', ajuda: 'Nome mostrado para o campo Identificação 1 do produto (por exemplo, "Referência" ou "Nº original"). No SAX desktop e no cadastro de grades do SAX Web, em branco aparece "Identificação 1"; no cadastro de produtos do SAX Web, em branco aparece "Referência".' },
	DESCRICAO_IDENTIFICACAO_2: { tipo: 'texto', max: 20, rotulo: 'Nome do campo "Identificação 2" do produto', ajuda: 'Nome mostrado para o campo Identificação 2 do produto. No SAX desktop e no cadastro de grades do SAX Web, em branco aparece "Identificação 2"; no cadastro de produtos do SAX Web, em branco aparece "Outro código".' },
	DEFINICAO_KILO_GRAMA: { tipo: 'lista', opcoes: { 0: 'Não definida', 1: 'Quilos (kg)', 2: 'Gramas (g)' }, rotulo: 'Unidade do peso do produto', ajuda: 'Em que unidade o peso do produto é informado (o peso vale para a unidade padrão). O cadastro de produtos do SAX desktop e o do SAX Web mostram a unidade ao lado do peso; não converte valores já gravados.' },
	GRAVAR_FOTO: { tipo: 'lista', opcoes: { C: 'Caminho do arquivo (pasta de fotos)', I: 'Imagem no banco de dados' }, rotulo: 'Como gravar as fotos dos produtos', ajuda: 'Vale no SAX desktop e no SAX Web. "Imagem no banco de dados" grava a foto dentro do cadastro (o SAX desktop só exibe fotos JPG nesse modo, por isso o SAX Web só aceita JPG). "Caminho do arquivo" copia a imagem (JPG ou PNG) para a pasta de fotos (parâmetro abaixo) com o nome <código do produto>-<item>, como 4698-001.jpg, e grava só esse nome. O SAX Web só grava na pasta quando o servidor dele tem acesso a ela (configurado pelo suporte); sem acesso, as fotos incluídas pelo SAX Web ficam no banco de dados e o SAX desktop, neste modo, não as exibe. O SAX Web mostra as fotos dos dois jeitos.' },
	SALVAR_COPIA_IMAGEM_EM_DISCO: { ...SN, rotulo: 'Salvar também uma cópia da foto na pasta', ajuda: 'Com as fotos gravadas no banco de dados, grava também uma cópia de cada foto na pasta de fotos: <código do produto>.JPG para a principal e <código>(1).JPG, <código>(2).JPG... para as seguintes. O SAX desktop grava ao salvar o produto; o SAX Web grava ao incluir, remover ou mudar a ordem das fotos, quando o servidor dele tem acesso à pasta. Cópias de fotos removidas não são apagadas da pasta.' },
	FOTOS: { tipo: 'texto', max: 255, rotulo: 'Pasta das fotos dos produtos', ajuda: 'Pasta (no computador ou na rede) onde o SAX desktop guarda as fotos dos produtos quando elas são gravadas como arquivo ou com cópia em disco. O SAX Web usa esta mesma pasta quando o servidor dele a enxerga pelo mesmo caminho; quando o caminho é do Windows (ex.: C:/... ou \\\\servidor\\pasta), o suporte informa ao SAX Web onde essa pasta está montada no servidor. Sem acesso, o SAX Web não grava nem lê arquivos nela.' },
	ATIVAR_RECURSOS_WMS: { ...SN, rotulo: 'Ativar recursos de armazém (WMS)', ajuda: 'Mostra no cadastro de produtos do SAX desktop a aba Armazém (produto controlado pelo armazém e volumes do produto). Só no SAX desktop: o cadastro de produtos do SAX Web não tem esses campos.' },
};
// Ramo da empresa (empresas.SISTEMA, ZCAD_EMPRSISTEMA no desktop): usado em várias telas
const SISTEMA_EMPRESA = {
	tipo: 'lista', opcoes: { P: 'Padrão', L: 'Livraria', O: 'Oficina', E: 'Educação' }, rotulo: 'Tipo de sistema da empresa',
	ajuda: 'Ramo da empresa no cadastro de empresas do desktop. É só o nome de alguns campos e telas; não muda contas nem regras de estoque. Com "Livraria", o cadastro de marcas passa a se chamar "Editoras / Marcas": no SAX desktop, no título das telas de consulta e de cadastro de marcas e no campo "Editora/Marca" de várias consultas; no SAX Web, no menu e nos títulos de Cadastros > Produtos > Marcas. No SAX Web vale a empresa do CNPJ do login (ou a primeira ativa).',
};
const PRODUTOS_EMPRESA = {
	SISTEMA: SISTEMA_EMPRESA,
	DECIMAL_PROD_QTDE: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais da quantidade', ajuda: 'Quantas casas decimais as quantidades de produtos mostram (estoque, compras e vendas) nesta empresa. No cadastro de produtos do SAX Web vale para o estoque mínimo, o máximo, o lote econômico, o saldo por setor e a quantidade e a perda dos componentes da estrutura (componente de unidade não fracionável aceita só número inteiro, como no desktop).' },
	DECIMAL_PROD_UNIT: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais do valor unitário', ajuda: 'Quantas casas decimais os valores unitários de produtos mostram (preços e custos) nesta empresa. O SAX Web também arredonda com elas os preços que calcula (Desbloqueio de produtos e cadastro de produtos): com até 3 casas o preço fica com 2 casas; com mais, fica com estas casas, e o preço que está a menos de 0,0005 de um valor redondo fica com 2 casas. No cadastro de produtos do SAX Web, os campos de preço e os custos mostram estas casas.' },
	INSERIR_COD_BARRAS_XML: { ...SN, rotulo: 'Levar o código de barras (GTIN) para a NF-e', ajuda: 'Com "Sim", o código de barras do produto vai para a nota fiscal eletrônica desta empresa e, por isso, o cadastro de produtos (SAX desktop e SAX Web) confere se ele é um GTIN válido (8, 12, 13 ou 14 dígitos com o dígito verificador certo) ao gravar um código de barras novo ou alterado.' },
};

const SO_BAIXA_DESKTOP = ' (Só no SAX desktop: a baixa de títulos ainda é feita no desktop.)';
const NA_BAIXA_PAGAR_WEB = ' Vale na baixa de pagamentos do SAX desktop e do SAX Web (Financeiro > Pagamentos > Pagar).';
const SO_BAIXA_PAGAR_DESKTOP = ' (Só no SAX desktop: a baixa de pagamentos do SAX Web ainda não usa este parâmetro.)';
const PAGAR_SISTEMA = {
	EXIBIR_NOME_CLI_FOR: { tipo: 'lista', opcoes: { R: 'Razão social', F: 'Nome fantasia' }, rotulo: 'Nome do fornecedor em destaque', ajuda: 'Qual nome do fornecedor aparece em destaque na listagem de contas a pagar (o outro aparece abaixo).' },
	ALTERAR_FILIAL_PAG_REC_FAT: { ...SN, rotulo: 'Alterar a empresa de títulos de faturamento', ajuda: 'Com "Sim", a empresa de um título (a receber ou a pagar) gerado por uma nota (faturamento) pode ser trocada ao editar o título. Com "Não", só os títulos lançados à mão podem mudar de empresa. Vale no Contas a receber e em Pagamentos.' },
	PERMITIR_BAIXA_MULTIPLA: { tipo: 'lista', opcoes: { S: 'Sim', N: 'Não', SIM_MESMO_PLANO_FINANCEIRO: 'Sim, do mesmo plano financeiro' }, rotulo: 'Permitir baixa de vários títulos de uma vez', ajuda: 'Permite marcar vários títulos (a receber ou a pagar) e baixá-los juntos. Com "Não", um título por vez; "Sim, do mesmo plano financeiro" só junta títulos a receber do mesmo plano financeiro. Vale no SAX desktop e na baixa do SAX Web (Contas a receber e Pagamentos).' },
	ATIVAR_TETO_GASTOS: { ...SN, rotulo: 'Ativar teto de gastos', ajuda: 'Com "Sim", o título a pagar que passa do teto de gastos da competência exige a permissão "Lançamentos acima do teto de gastos" (115.22). O teto vem do cenário marcado como teto de gastos (ano, centro de custo, projeto e atividade), no valor do mês para o plano financeiro; o já lançado soma os títulos a pagar da competência (pelo rateio, quando o título tem). Vale no SAX desktop e no SAX Web: Novo pagamento (inclusive parcelado), alteração do valor ou da classificação do título e nota de entrada de fornecedor que gera financeiro.' },
	CONCILIACAO_BAIXA: { ...SN, rotulo: 'Baixa já conciliada', ajuda: `Já vem marcada na baixa a opção "Conciliar": sem caixa aberto, o lançamento na conta (e os de juros, multa e desconto lançados à parte) nasce conciliado na data do pagamento, sem passar pela conciliação bancária. O usuário pode desmarcar. O mesmo parâmetro vale na baixa de recebimentos.${NA_BAIXA_PAGAR_WEB}` },
	ATUAL_DATA_PAGAR: { ...SN, rotulo: 'Vencimento do saldo da baixa parcial = data do pagamento', ajuda: 'Quando sobra saldo a pagar (baixa parcial, ou título gerado por agrupamento pago em parte, cujo restante volta para os títulos originais), o título com o saldo fica com o vencimento na data do pagamento ("Sim") ou mantém o vencimento original ("Não"). No SAX Web vale na baixa parcial da janela de pagamento, na baixa pelo retorno bancário e na conciliação.' },
	HISTORICO_ORIGINAL_BAIXA_MULTIP: { ...SN, rotulo: 'Histórico original na baixa de vários títulos', ajuda: `Na baixa de vários títulos de uma vez, cada título e cada lançamento ficam com o histórico do próprio título ("Sim"), e o campo Histórico da janela fica travado. Com "Não", vale o histórico da janela, que já vem com os históricos dos títulos e o tipo de pagamento ("Tip.Pag: …").${NA_BAIXA_PAGAR_WEB}` },
	FOCAR_PAGAR: { tipo: 'lista', opcoes: { C: 'Cheques', D: 'Dinheiro', V: 'Valor' }, rotulo: 'Campo que recebe o foco na baixa de pagamentos', ajuda: 'Em qual campo a tela de baixa de pagamentos do desktop começa. (Só no SAX desktop: a janela do SAX Web começa pela conta da baixa ou, com o caixa aberto, pelos valores do título.)' },
	TROCO: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Plano financeiro do crédito do fornecedor usado na baixa (código)', ajuda: `Plano financeiro do lançamento no caixa quando o pagamento usa o crédito disponível do fornecedor.${SO_BAIXA_PAGAR_DESKTOP} No SAX Web o pagamento ainda é só em dinheiro.` },
	MULT_PAGAR: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Plano financeiro da baixa de vários títulos (código, sem uso)', ajuda: 'Gravado pela tela de parâmetros do SAX desktop para o lançamento único da baixa de vários títulos, mas a rotina que o usava está desativada no desktop: cada título tem o próprio lançamento, no plano financeiro do título. Mantido aqui só para consulta.' },
};
const PAGAR_EMPRESA = {
	PAG_ACEITE: { ...SN, rotulo: 'Só baixar pagamentos com aceite', ajuda: 'O título só pode ser baixado depois de marcado como aceito. Vale na baixa do SAX desktop e na do SAX Web (baixa de pagamentos e conciliação bancária).' },
	alcada_ativa: { ...SN, padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Aprovação por alçadas', ajuda: 'Com "Sim", os títulos a pagar lançados nesta empresa a partir da data de corte passam pela cadeia de aprovação por alçadas (Financeiro > Cadastros > Alçadas) e só podem ser baixados depois de autorizados. Vale no SAX Web, no aplicativo e no SAX desktop (o banco recusa a baixa e a liberação do título fora da cadeia). Títulos que já nascem pagos ficam fora. Nem supervisor nem a permissão "Baixar sem aprovação" passam por cima da alçada.' },
	alcada_data_corte: { tipo: 'data', padrao: null, tabela: 'empresa_parametros', rotulo: 'Alçadas: data de corte', ajuda: 'Só os títulos lançados a partir desta data entram na aprovação por alçadas; os anteriores seguem a regra de antes. Em branco, vale a partir do dia em que a alçada for ativada. (Só no SAX Web.)' },
	alcada_documento_ausente: { tipo: 'lista', opcoes: { J: 'Exigir justificativa', B: 'Bloquear a aprovação' }, padrao: 'J', tabela: 'empresa_parametros', rotulo: 'Alçadas: título sem documento fiscal', ajuda: 'O que fazer quando o título não tem documento fiscal anexado (nota, XML ou boleto): bloquear a aprovação até anexar, ou deixar aprovar com uma justificativa registrada na trilha. (Só no SAX Web e no aplicativo.)' },
	alcada_prazo_pendente_horas: { tipo: 'numero', min: 1, max: 720, padrao: 24, tabela: 'empresa_parametros', rotulo: 'Alçadas: prazo de retorno de uma dúvida (horas)', ajuda: 'Quando o aprovador envia o título para pendente, o prazo de resposta já vem com este número de horas. Vencido o prazo, o aprovador e o Financeiro recebem aviso. O título continua contando para o vencimento. (Só no SAX Web e no aplicativo.)' },
	RECIBO_BAIXA: { ...SN, rotulo: 'Emitir recibo ao baixar', ajuda: `Ao concluir a baixa de pagamentos desta empresa, pergunta "Deseja emitir um recibo agora?" e abre o recibo de cada título pago (exige a permissão "Emitir Recibo (baixados)", 115.12). O mesmo parâmetro vale na baixa de recebimentos do SAX desktop.${NA_BAIXA_PAGAR_WEB}` },
	CODIGO_RECIBO_PAGAMENTO: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Modelo do recibo de pagamento (código do relatório)', ajuda: 'Relatório personalizado usado no recibo de pagamento do SAX desktop nesta empresa. Zero usa o recibo padrão. O SAX Web emite o recibo no modelo próprio, com os dados da empresa e do fornecedor.' },
};

const AUX_SISTEMA = {
	EXIBIR_NOME_FILIAL: { tipo: 'lista', opcoes: { R: 'Razão social', F: 'Nome fantasia', Z: 'Nome reduzido' }, rotulo: 'Nome das empresas nas listas', ajuda: 'Qual nome da empresa aparece nas listas de empresas do SAX desktop (transações, setores, séries, fluxo de caixa e relatórios).' },
	FATURAR_AUTOMATICO: { ...SN, rotulo: 'Faturamento automático de pedidos', ajuda: 'Com "Sim", as transações de venda e de complemento já vêm com "Faturar automático" marcado (sem poder desmarcar), no SAX desktop e no cadastro de transações do SAX Web, e o desktop fatura sozinho os pedidos aprovados dessas transações. Com "Não", cada transação de venda ou complemento escolhe se fatura automático.' },
	COMPOSICAO_DESCRICAO_PROD_GRADE: { tipo: 'lista', opcoes: { DESCRICAO_PRODUTO: 'Descrição do produto', IDENTIFICACAO1: 'Identificação 1', IDENTIFICACAO2: 'Identificação 2' }, rotulo: 'Onde gravar a descrição montada da grade', ajuda: 'Valor inicial, nas grades novas (SAX desktop e cadastro de grades do SAX Web), do campo "Onde gravar a descrição montada": a descrição personalizada dos produtos gerados pela grade (o modelo com [GRADE.DESCRIÇÃO], [COR.VALOR] etc.) vai na própria descrição do produto ou em um dos campos de identificação; nos dois últimos casos a descrição do produto fica "<descrição da grade> - <valores>". Cada grade guarda a escolha dela.' },
	DESCRICAO_IDENTIFICACAO_1: PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1,
	DESCRICAO_IDENTIFICACAO_2: PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2,
	OBRIGATORIO_ANEXO_PEDIDO: { ...SN, rotulo: 'Permitir exigir anexo no pedido', ajuda: 'Com "Sim", o cadastro de tipos de pedido (SAX desktop e SAX Web) libera a opção "Anexo obrigatório no pedido"; com "Não", a opção fica travada e não pode ser marcada (os tipos que já a tinham continuam como estão). Com ela marcada, o orçamento desse tipo só vira pedido com um arquivo anexado (no SAX desktop e no SAX Web: Finalizar e "Salvar e finalizar" pedem o anexo, incluído em Mais ações > Anexos).' },
};
const FINANCEIRO_SISTEMA = {
	VALIDAR_CODIGO_RELACIONAL_FINANCEIRO: { ...SN, rotulo: 'Exigir código relacional no plano financeiro', ajuda: 'Os planos financeiros operacionais só são gravados com o código relacional preenchido.' },
	ATUALIZAR_TITULOS_INDICE_FINAN: { ...SN, rotulo: 'Atualizar títulos por índice financeiro', ajuda: 'Libera nos tipos de recebimento o índice financeiro (capitalizado ou simples) usado para corrigir o valor dos títulos a receber na baixa. Com "Sim", o agrupamento/desmembramento de recebimentos (valor atualizado e honorários) é feito só no SAX desktop.' },
	SEGUNDO_AGRUPAMENTO: { ...SN, rotulo: 'Permitir agrupar de novo títulos gerados por agrupamento', ajuda: 'Com "Sim", o Agrupar/desmembrar (recebimentos e pagamentos, no SAX desktop e no SAX Web) também oferece os títulos que já foram gerados por um agrupamento, avisando que a operação não poderá ser desfeita pelo cancelamento do agrupamento anterior. Com "Não", só títulos que nunca participaram de um agrupamento.' },
};
const CAIXA_SISTEMA = {
	TRANSFERENCIAS: { tipo: 'numero', min: 0, max: 9999999, rotulo: 'Plano financeiro das transferências do caixa (código)', ajuda: 'Código do plano financeiro (operacional e ativo) que já vem no encerramento do caixa, no lançamento que leva o dinheiro do caixa para a conta. Vale no Resumo de caixa/balcão do SAX Web e do SAX desktop; pode ser trocado na hora de encerrar. Zero deixa sem plano padrão (o encerramento pede o plano).' },
};
const FINANCEIRO_EMPRESA = {
	REC_PADRAO: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Tipo de recebimento padrão (código)', ajuda: 'Código do tipo de pagamento/recebimento que já vem nas parcelas de vendas e notas desta empresa. O tipo padrão não pode ser inativado.' },
	REC_PADRAO_DESC: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Tipo de recebimento padrão do desconto de duplicatas e de cheques (código)', ajuda: 'Código do tipo de pagamento/recebimento que já vem no filtro dos títulos ao montar um desconto de duplicatas e que fica nos títulos a pagar gerados na efetivação do desconto (juros, IOF, contrato e documento) e no cancelamento do desconto de um título. Vale no SAX desktop e no SAX Web (Financeiro > Descontos de duplicatas). Também fica nos títulos a pagar do desconto de cheques (ver o assunto Cheques). Zero deixa sem tipo.' },
	SETOR_PADRAO_PEDIDO_ID: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Setor padrão do pedido (código)', ajuda: 'Código do setor que já vem nos pedidos e nas notas desta empresa quando a configuração de vendas não define outro. Zero deixa sem setor padrão.' },
};
const CHEQUES_SISTEMA = {
	EMPRESA_CHEQUE_DESCONTADO: { ...SN, rotulo: 'Informar a empresa no cheque recebido', ajuda: 'Com "Sim", o cadastro de cheques recebidos (SAX desktop e SAX Web) mostra o campo "Empresa", que indica a empresa onde o cheque será depositado ou descontado; o SAX Web também mostra a empresa na prévia e permite filtrar os cheques por ela. Na escolha dos cheques do depósito (SAX desktop e SAX Web, Depósitos de cheques) e no relatório de cheques recebidos do desktop, libera o filtro por essa empresa. Com "Não", o campo fica escondido e o cheque vale para a empresa dos títulos recebidos com ele.' },
	DESCONTAR_CHEQUE_RETROATIVO: { ...SN, rotulo: 'Permitir desconto de cheque com data retroativa', ajuda: 'Com "Não", o desconto de cheques não deixa incluir cheques que vencem até a data do desconto (já vencidos ou vencendo no dia). Vale no SAX Web (Financeiro > Movimento de cheques > Descontos de cheques, conferido na escolha dos cheques e ao gravar) e no SAX desktop, onde a comparação é feita com a data de hoje. Com "Sim", aceita cheques de qualquer vencimento.' },
};
const CHEQUES_EMPRESA = {
	CLIENTE_PADRAO: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Cliente padrão (código)', ajuda: 'Código do cliente que já vem preenchido num cheque recebido novo (SAX desktop e SAX Web) e no cliente dos cheques de entrada de um desconto de cheques (SAX Web, Descontos de cheques: os cheques que o banco ou a factoring entrega como parte do pagamento, cadastrados ao efetuar o desconto). Zero deixa o campo em branco.' },
	CONTA_CAIXA: { tipo: 'numero', min: 0, max: 9999999, rotulo: 'Conta caixa da empresa (código)', ajuda: 'Código da conta movimento usada como caixa da empresa. No cadastro de cheques recebidos (SAX desktop e SAX Web) é a conta de origem que já vem preenchida quando o colaborador não tem uma conta padrão em Colaboradores > Contas do colaborador e não está com caixa aberto. Zero deixa sem conta padrão.' },
	MSG_EXPORTACAO_DUPLICATAS: { tipo: 'texto', max: 255, rotulo: 'Mensagem da exportação de cheques e duplicatas', ajuda: 'Texto gravado na primeira linha do arquivo de exportação no layout RGBsys: dos cheques recebidos (SAX Web, Cheques recebidos > Exportar para o RGBsys, e SAX desktop) e das duplicatas (SAX desktop). Em branco, o arquivo começa direto pelos cheques ou duplicatas. No SAX Web, com cheques de mais de uma empresa no mesmo arquivo, vale o texto da empresa do login (e, se estiver em branco, o da primeira empresa dos cheques que tiver um).' },
	REC_PADRAO_DESC: { ...FINANCEIRO_EMPRESA.REC_PADRAO_DESC, ajuda: 'Código do tipo de pagamento/recebimento que fica nos títulos a pagar gerados pelo desconto de cheques (juros, IOF e tarifas, na efetivação) e pelo cancelamento do desconto de um cheque com juros (SAX desktop e SAX Web, Descontos de cheques e Cheques recebidos > Cancelar desconto). O mesmo parâmetro vale no desconto de duplicatas (ver o assunto Financeiro). Zero deixa sem tipo.' },
};

// Cobranças (desktop FINANCEIRO/ImprimeDuplicatas.pas e FuncoesFinanceiro.inserirHistoricoDeCobranca; SAX Web
// Financeiro > Cobranças, controllers/financeiro/cobranca_envio.js). O servidor de e-mail do financeiro fica no cadastro
// de empresas (Parâmetros > Empresas > E-mail de envio > Financeiro), não aqui.
const COBRANCAS_SISTEMA = {
	ENVIO_MAX_SIMULTANEIO_EMAIL: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Máximo de títulos por envio de cobrança', ajuda: 'Quantos títulos podem ser enviados de uma vez na tela de cobranças (carta de cobrança e boleto, por e-mail ou WhatsApp). Acima disso o envio é recusado e pede para marcar menos títulos. No SAX Web vale o menor entre este número e 100; zero deixa só o limite de 100 do SAX Web. No SAX desktop, zero impede o envio.' },
};
const COBRANCAS_EMPRESA = {
	HISTORICO_COBRANCA_AUTOMATICO: { ...SN, rotulo: 'Inserir histórico de cobrança automaticamente', ajuda: 'Ao enviar o boleto por e-mail ou WhatsApp, o sistema grava sozinho uma linha no histórico de cobrança do título (ex.: "O BOLETO FOI ENVIADO POR EMAIL"), com o usuário, a data e a hora. No SAX desktop vale também para a impressão do boleto, a carta de cobrança e o registro do boleto pela API do banco.' },
};

const SO_EMAIL_DESKTOP = ' (Só no SAX desktop: o SAX Web ainda não envia estes e-mails.)';
const COMPRAS_SISTEMA = {
	APROVAR_ORCAMENTO_COMPRA_AUTOMA: { ...SN, rotulo: 'Aprovar automaticamente o orçamento de compra', ajuda: 'Todo orçamento de compra novo já nasce aprovado em nome de quem o cadastrou; falta só finalizar para virar pedido.' },
	DATA_PARCELAS_PEDIDO_COMPRA: { tipo: 'lista', opcoes: { DATA_CADASTRO: 'Data do orçamento', DATA_PREVISAO_ENTREGA: 'Previsão de entrega' }, rotulo: 'Base dos vencimentos do orçamento de compra', ajuda: 'Data a partir da qual os vencimentos das parcelas são contados. Pela previsão de entrega, mudar a previsão permite deslocar os vencimentos.' },
};
const COMPRAS_EMPRESA = {
	SEPAR_AUTO_COMPRA: { ...SN, rotulo: 'Separar automaticamente o pedido de compra', ajuda: 'Ao finalizar ou reabrir um pedido de compra, os produtos sem controle de lote/série já ficam separados.' },
	ENVIA_EMAIL_APROVA_PED_COMPRA: { ...SN, rotulo: 'E-mail ao aprovar o pedido de compra', ajuda: `Envia e-mail ao comprador quando o orçamento de compra é aprovado.${SO_EMAIL_DESKTOP} O aviso no sino do comprador (SAX Web e aplicativo) é sempre enviado quando o orçamento é aprovado ou reprovado pelo SAX Web ou pelo aplicativo, independente deste parâmetro.` },
	ENVIA_EMAIL_FINALIZA_PED_COMPRA: { ...SN, rotulo: 'E-mail ao finalizar o pedido de compra', ajuda: `Envia e-mail ao comprador quando o orçamento vira pedido.${SO_EMAIL_DESKTOP}` },
	ENVIA_STATUS_ORDEM_COMPRA: { ...SN, rotulo: 'E-mail com o status do pedido de compra', ajuda: `Liga o envio dos e-mails de status do pedido de compra (aprovação, finalização e cancelamento).${SO_EMAIL_DESKTOP} O aviso no sino do comprador (SAX Web e aplicativo) é sempre enviado quando o orçamento é aprovado ou reprovado pelo SAX Web ou pelo aplicativo, independente deste parâmetro.` },
};
const VENDAS_COMPRAS_SISTEMA = {
	AGRUPA_PRODUTOS_VENDA: { ...SN, rotulo: 'Agrupar produto repetido', ajuda: 'Ao lançar de novo um produto que já está no orçamento, soma a quantidade na linha existente em vez de criar outra.' },
};
const VENDAS_COMPRAS_EMPRESA = {
	VER_INATIVO: { ...SN, rotulo: 'Bloquear produto inativo', ajuda: 'Não deixa lançar produto, serviço ou grade inativos nos orçamentos e pedidos de venda e de compra.' },
	VER_REPETIDO: { ...SN, rotulo: 'Bloquear produto repetido', ajuda: 'Não deixa lançar o mesmo produto duas vezes no orçamento, salvo se "Agrupar produto repetido" estiver ligado.' },
	UNIT_ZERADO: { ...SN, rotulo: 'Permitir valor unitário zerado', ajuda: 'Com "Não", o valor unitário dos produtos e serviços precisa ser maior que zero nos orçamentos e pedidos.' },
	FRETE: { tipo: 'lista', opcoes: { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio remetente', D: 'Próprio destinatário', S: 'Sem frete' }, rotulo: 'Frete padrão do orçamento novo', ajuda: 'Modalidade do frete que já vem escolhida nos orçamentos novos de venda e de compra desta empresa.' },
	OBSERVACOES: { tipo: 'texto', max: 255, rotulo: 'Observações padrão do orçamento novo', ajuda: 'Texto que já vem preenchido nas observações dos orçamentos novos desta empresa.' },
};

const SO_DESKTOP_VENDAS = ' (Só no SAX desktop: a tela de vendas do SAX Web não tem este campo.)';
const VENDAS_SISTEMA = {
	PERMISSAO_FILIAL_SETOR: { tipo: 'lista', opcoes: { FILIAL: 'Só empresas liberadas', SETOR: 'Empresa e setor liberados (setor obrigatório)', FILIAL_E_SETOR: 'Empresa e setor liberados', FILIAL_OU_SETOR: 'Empresa ou setor liberado' }, rotulo: 'Quem vê os orçamentos, OS e pedidos', ajuda: 'Para quem não é supervisor. No SAX Web vale sempre a empresa liberada em Liberação de filial; com as opções de setor, o colaborador vê só os registros dos setores liberados a ele. No SAX desktop, "Empresa ou setor liberado" também mostra registros de outras empresas pelo setor. Registros sem empresa ou sem setor aparecem para todos.' },
	SETOR_ESTOQU_FILIAL_SELECIONADA: { ...SN, rotulo: 'Setor de estoque só da empresa do orçamento', ajuda: 'Com "Sim", a busca do setor de estoque no orçamento, na ordem de serviço e no pedido mostra só os setores da empresa escolhida (quem tem a permissão Setores > "Selecionar setor de filial distinta da venda/faturamento", 050.08, vê todos). Com "Não", mostra os setores de todas as empresas liberadas ao usuário. Vale no SAX desktop e no SAX Web.' },
	TIPO_PEDIDO_PADRAO_ID: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Tipo de pedido padrão (código)', ajuda: 'Tipo de pedido que já vem preenchido em um orçamento novo. Zero = nenhum.' },
	TIPO_PEDIDO_OBRIGATORIO: { ...SN, rotulo: 'Exigir tipo de pedido', ajuda: 'O orçamento só é gravado com o tipo de pedido informado.' },
	EXIGIR_CONTATO: { ...SN, rotulo: 'Exigir contato no orçamento', ajuda: 'O orçamento só é gravado com o nome do contato preenchido.' },
	EXIGIR_ID_INTERNA: { ...SN, rotulo: 'Exigir identificação interna', ajuda: 'O orçamento (e, no desktop, a nota de permuta) só é gravado com a identificação interna preenchida.' },
	REPET_IDINTERNA: { ...SN, rotulo: 'Permitir identificação interna repetida', ajuda: 'Com "Não", a mesma identificação interna não pode estar em dois orçamentos/pedidos (nem em duas notas, no desktop).' },
	TRANSPORTADOR_VENDA_OBRIGATORIO: { ...SN, rotulo: 'Exigir frete e transportadora na venda', ajuda: 'Nas vendas (não em OS) é preciso escolher a modalidade de frete e a transportadora. Vale também na nota de saída de venda (SAX desktop e SAX Web): sem frete ou sem transportadora, a nota não é gravada.' },
	MOTIVO_EXCLUIR_REPROVAR_ORC: { ...SN, rotulo: 'Pedir motivo ao excluir ou reprovar', ajuda: 'Ao excluir ou reprovar um orçamento, pede um motivo com pelo menos 10 caracteres. O da reprovação vai para as observações; o da exclusão, para o log.' },
	ESTORNAR_PEDIDO_DESTACADO: { ...SN, rotulo: 'Permitir estornar pedido destacado', ajuda: 'Com "Não", só um supervisor estorna (volta a orçamento) um pedido destacado.' },
	ESTORNAR_PEDIDO_PRONTA_ENTREGA: { ...SN, rotulo: 'Permitir estornar pedido em pronta-entrega', ajuda: 'Com "Não", só um supervisor estorna um pedido em pronta-entrega.' },
	PERMITIR_VENDA_ABAIXO_CUSTO: { ...SN, rotulo: 'Permitir vender abaixo do custo', ajuda: 'Com "Não", o produto não pode ficar abaixo do custo médio, salvo para quem tem "Permitir venda abaixo do custo" (017.72 no orçamento; 031.22 na nota de saída, menos devolução e complementar, no SAX desktop e no SAX Web).' },
	VERIFICA_ORCAMENTO_ABERTO: { ...SN, rotulo: 'Avisar orçamento em aberto do cliente', ajuda: 'Ao gravar um orçamento, avisa se o cliente já tem outros em aberto ou aprovados (só informa).' },
	COPIAR_OBS_CLIENTE_NO_ORCAMENTO: { ...SN, rotulo: 'Copiar as observações do cliente', ajuda: 'O orçamento novo sem observações recebe as observações do cadastro do cliente.' },
	DESABILITAR_DUPLICAR_ORCA: { ...SN, rotulo: 'Bloquear a duplicação de orçamentos', ajuda: 'Com "Sim", a ação Duplicar fica bloqueada para todos.' },
	EXIGIR_MIDIA: { ...SN, rotulo: 'Exigir mídia no orçamento sem empresa', ajuda: `Exige a mídia (como o cliente chegou) nos orçamentos sem empresa.${SO_DESKTOP_VENDAS}` },
	QUANTIDADE_ZERO_ORCAMENTO: { ...SN, rotulo: 'Permitir quantidade zero no orçamento', ajuda: `Com "Sim", o item pode ficar com quantidade zero; com "Não", zerar a quantidade exclui o item.${SO_DESKTOP_VENDAS}` },
	VERIFICA_ESTOQ_GRAVAR_ORCAMENTO: { ...SN, rotulo: 'Conferir o estoque ao gravar o orçamento', ajuda: `Ao gravar um orçamento novo, avisa os itens sem estoque suficiente (só o supervisor confirma).${SO_DESKTOP_VENDAS}` },
	VENDEDOR_PRINC: { tipo: 'lista', opcoes: { O: 'Usuário logado', C: 'Vendedor do cliente', L: 'Usuário logado (troca com o cliente)', V: 'Escolher sempre' }, rotulo: 'Vendedor principal do orçamento novo', ajuda: `De onde vem o vendedor principal de um orçamento, contrato ou renovação de assinatura novos.${SO_DESKTOP_VENDAS} Na nota de saída manual do SAX Web vale como no desktop: "Usuário logado (troca com o cliente)" = o usuário; "Escolher sempre" = nenhum; as outras = o vendedor do cliente ou, sem ele, o usuário. Trocar o vendedor da nota exige "Alterar Vendedor" (031.03).` },
	VENDEDOR_SEC: { tipo: 'lista', opcoes: { V: 'Nenhum', L: 'Usuário logado', C: 'Vendedor do cliente' }, rotulo: 'Vendedor secundário do orçamento novo', ajuda: 'Quem entra na lista de vendedores do orçamento, ordem de serviço ou contrato novo, depois do vendedor do registro (a lista é a usada na comissão sobre o pedido e no faturamento); os associados do vendedor entram em seguida. Vale no SAX desktop, no SAX Web e no aplicativo. No SAX Web e no aplicativo a lista não aparece na tela: trocar o vendedor de um registro troca só o primeiro da lista; vendedores e indicações a mais continuam sendo incluídos no SAX desktop.' },

	// Preço de venda do item (etapa 2 do orçamento, 20/11/2026: services/precos/venda.js, o mesmo cálculo no SAX Web e no aplicativo)
	APLICAR_DESCONTO_CLIENTE: { tipo: 'lista', opcoes: { I: 'Implícita (no preço)', E: 'Explícita (no desconto do item)' }, rotulo: 'Como aplicar o desconto do cliente', ajuda: 'O desconto do cadastro do cliente (e o da forma de pagamento) entra no orçamento: "Implícita" já tira o desconto do valor unitário do item; "Explícita" mantém o preço da tabela no unitário e põe o desconto no campo de desconto do item. Quando só a forma de pagamento tem desconto, ele sempre vai para o campo de desconto do item, como no desktop. Vale nos orçamentos, pedidos e ordens de serviço do SAX desktop, do SAX Web e do aplicativo. (No SAX desktop, com "Explícita" o desconto da forma de pagamento se perdia quando o cliente também tinha desconto; no SAX Web os dois vão para o desconto do item.)' },
	PROM_DIRETA: { ...SN, rotulo: 'Aplicar o preço promocional direto na venda', ajuda: 'Com "Sim" (ou em branco), o produto em promoção (marcado como promocional, com o preço promocional e a validade em dia) entra no orçamento pelo preço promocional, sem os descontos do cliente e da forma de pagamento. Com "Não", entra pelo preço normal e o vendedor pode dar desconto até o preço promocional. Vale no SAX desktop, no SAX Web e no aplicativo.' },
	DESCONTO_ACIMA_MAX_SUPERVISOR: { ...SN, rotulo: 'Liberar desconto acima do máximo com o supervisor', ajuda: 'Com "Sim", quando o item fica abaixo do preço mínimo (desconto acima do máximo do produto, da forma de pagamento ou da promoção), o vendedor pode pedir a liberação: um colaborador com a permissão "Preço abaixo do mínimo" (017.14) informa o usuário e a senha na hora. A liberação vale para aquele produto e até aquele valor, fica registrada no log e, no SAX Web e no aplicativo, vale por 30 minutos (as senhas erradas contam para o bloqueio do login). Com "Não", só quem tem a 017.14 vende abaixo do mínimo.' },
	ALTERAR_VALOR_UNITARIO_PRODUTO: { ...SN, rotulo: 'Buscar o preço de novo ao editar o item', ajuda: `Ao abrir um item já lançado para editar, com "Sim" o desktop busca de novo o preço na tabela; com "Não" mantém o valor unitário do item.${SO_DESKTOP_VENDAS} No SAX Web o item editado mantém o seu valor e os preços são buscados de novo quando o cliente, a forma de pagamento ou a tabela mudam.` },
};
const VENDAS_EMPRESA = {
	DIAS_VALIDADE_ORCAMENTO: { tipo: 'numero', min: 0, max: 365, rotulo: 'Validade do orçamento (dias)', ajuda: 'A validade do orçamento novo é a data de cadastro mais estes dias. Zero = sem validade.' },
	CENTRO_CUSTO_OBRIGATORIO: { ...SN, rotulo: 'Centro de custo obrigatório', ajuda: 'O orçamento (não a OS), a nota de saída e os títulos a pagar e a receber só são gravados com o centro de custo informado, nesta empresa.' },
	PROJETO_OBRIGATORIO: { ...SN, rotulo: 'Projeto obrigatório no orçamento', ajuda: 'O orçamento desta empresa só é gravado com um projeto (não vale para ordem de serviço nem contrato); a nota de saída que gera financeiro também. Só com o módulo Projetos liberado. Vale no SAX desktop e no SAX Web.' },
	ATIVIDADE_OBRIGATORIA: { ...SN, rotulo: 'Atividade obrigatória no orçamento', ajuda: 'O orçamento desta empresa só é gravado com uma atividade do projeto (não vale para ordem de serviço nem contrato); a nota de saída que gera financeiro também. Só com o módulo Projetos liberado. Vale no SAX desktop e no SAX Web.' },
	CLIENTE_PADRAO: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Cliente padrão (código)', ajuda: 'Cliente que já vem no orçamento novo e no lançamento novo de Financeiro > Clientes > Créditos de clientes. Zero = nenhum.' },
	TABELA_PRECO_PADRAO_ID: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Tabela de preços padrão (código)', ajuda: 'Tabela de preços usada no orçamento novo sem tabela.' },
	VER_CLIENTE_INATIVO: { ...SN, rotulo: 'Bloquear cliente inativo', ajuda: 'Não deixa usar cliente inativo no orçamento ("Este Cliente está Inativo!").' },
	EXIGIR_MIDIA: { ...SN, rotulo: 'Exigir mídia', ajuda: `Exige a mídia nos orçamentos e nas notas com comissão desta empresa.${SO_DESKTOP_VENDAS} Na nota do desktop o aviso nunca impede gravar, e a nota de saída do SAX Web não pede a mídia.` },
	// Etapa 6 do cálculo de impostos (docs/fiscal/08_etapa6_proposta.md): tipo 'transacao' = código de uma transação de
	// saída para cliente, ativa, de venda/outras saídas/transferência da empresa (0/vazio = NULL), conferido na gravação
	transacao_venda: { tipo: 'transacao', min: 0, max: 99999, padrao: null, tabela: 'empresa_parametros', rotulo: 'Transação dos orçamentos e pedidos do SAX Web e do aplicativo', ajuda: 'Transação fiscal usada para calcular os impostos (CFOP, regras de ICMS, IPI, PIS/COFINS, FCP e IBS/CBS) dos orçamentos, pedidos e ordens de serviço lançados no SAX Web e no aplicativo, gravada no pedido. Em branco, a tela mostra o campo Transação para o vendedor escolher (só as transações liberadas a ele) e ela passa a ser obrigatória para finalizar o pedido. Preenchida, o campo fica oculto e vale esta. Mudar a transação aqui vale para os orçamentos novos; os já gravados mantêm a deles. (Só no SAX Web e no aplicativo; o SAX desktop continua sem transação no orçamento.)' },
	// Desconto máximo do vendedor (services/vendas/desconto_vendedor.js; scripts_banco/script_desconto_vendedor.sql). Só do
	// SAX Web e do aplicativo: o desktop não tem limite por vendedor (levantamento de 05/11/2026)
	desconto_vendedor_ativo: { ...SN, padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Limitar o desconto do vendedor', ajuda: 'Com "Sim", nesta empresa o vendedor dá desconto até o "Desconto máximo do vendedor (%)" nos orçamentos, pedidos e ordens de serviço do SAX Web e do aplicativo. O desconto de cada item é medido sobre o preço do cliente (o da tabela já com os descontos automáticos do cliente e da forma de pagamento) e inclui o desconto geral do orçamento e o valor unitário digitado abaixo do preço. Acima do limite o orçamento pode ser salvo, mas só é finalizado (vira pedido) com a autorização de um supervisor ou de um colaborador com a permissão "Preço abaixo do mínimo" (017.14), que informa o usuário e a senha na hora; quem autorizou fica no log do orçamento. Supervisores e quem tem a 017.14 não têm este limite. O desconto máximo do produto, da forma de pagamento e da promoção continua valendo, e alterar o valor unitário continua exigindo a permissão 017.61. (Só no SAX Web e no aplicativo: o SAX desktop não confere este limite.)' },
	// Orçamento de venda: e-mail com o PDF e "Atualizar custos e valores" (ORCAMENTOS.pas 3198 e 4462; uAtualizacaoValoresOrcamento.pas)
	RELATORIO_ORCAMENTO_ANEXO_EMAIL: { ...SN, rotulo: 'Anexar o orçamento em PDF no e-mail', ajuda: 'Com "Sim", o "Enviar por e-mail" do orçamento e do pedido desta empresa leva o documento em PDF anexo. No SAX Web o PDF é o do modelo de documento padrão do orçamento ou do pedido (Parâmetros > Modelos de documentos, o mesmo do "Imprimir com modelo (PDF)"); sem modelo, o e-mail sai sem o anexo e a tela avisa. No SAX desktop, o relatório escolhido na hora. Ordens de serviço e contratos não levam o anexo.' },
	// E-mail e link online do orçamento (services/vendas/orcamento_email.js e controllers/vendas/orcamento_link.js). A conta
	// de e-mail da empresa fica no cadastro (Parâmetros > Empresas > E-mail de envio > Orçamentos e pedidos)
	EMAIL_VENDEDOR_ORCAMENTO: { ...SN, rotulo: 'Enviar orçamentos pela conta de e-mail do vendedor', ajuda: 'Com "Sim", o "Enviar por e-mail" do orçamento e do pedido sai pela conta de e-mail do vendedor do registro (Cadastros > Colaboradores > Conta de e-mail), quando ela estiver completa (e-mail, servidor, porta, usuário e senha); incompleta, sai pela conta de orçamentos da empresa e a tela avisa. Com "Não", sai sempre pela conta da empresa. No SAX Web, cada colaborador pode fugir deste padrão na conta de e-mail dele ("Sempre a conta do colaborador" ou "Sempre a conta da empresa"); no SAX desktop vale só este parâmetro.' },
	orcamento_email_assunto: { tipo: 'texto', max: 200, padrao: '', tabela: 'empresa_parametros', rotulo: 'Assunto do e-mail do orçamento', ajuda: 'Assunto do "Enviar por e-mail" do orçamento, pedido, ordem de serviço e contrato desta empresa. Marcadores: {tipo} (Orçamento, Pedido de venda...), {numero}, {cliente}, {empresa} e {vendedor}. Ex.: "{tipo} nº {numero} - {empresa}". Em branco, vale "{tipo} nº {numero} - {empresa}". (Só no SAX Web e no aplicativo.)' },
	orcamento_validade_link_dias: { tipo: 'numero', min: 1, max: 90, padrao: 30, tabela: 'empresa_parametros', rotulo: 'Validade máxima do link online do orçamento (dias)', ajuda: 'O link para o cliente ver o orçamento ou o pedido online vale até a validade do orçamento, mas nunca mais que estes dias a partir de quando foi gerado (no pedido, sempre estes dias). O link do orçamento também encerra quando ele vira pedido, é cancelado ou reprovado. (Só no SAX Web.)' },
	ATUALIZA_PRECO_ORCAMENTO_PEDIDO: { tipo: 'lista', opcoes: { SEMPRE: 'Sempre', PERGUNTAR: 'Perguntar', NUNCA: 'Nunca' }, rotulo: 'Atualizar os preços em "Atualizar custos e valores"', ajuda: 'Na ação "Atualizar custos e valores" do orçamento (permissão 017.70): "Sempre" leva os itens ao preço atual do cliente (tabela, promoção em dia, cliente e forma de pagamento); "Perguntar" deixa quem atualiza escolher; "Nunca" mantém os preços e atualiza só os custos. O desconto do item fica quando cabe no novo preço mínimo. No SAX desktop vale também na finalização.' },
	ATUALIZA_CUSTO_ORCAMENTO_PEDIDO: { tipo: 'lista', opcoes: { SEMPRE: 'Sempre', PERGUNTAR: 'Perguntar', NUNCA: 'Nunca' }, rotulo: 'Atualizar os custos em "Atualizar custos e valores"', ajuda: 'Na ação "Atualizar custos e valores" do orçamento (permissão 017.70): "Sempre" grava nos itens o custo médio e o último custo atuais do cadastro do produto e do serviço (base da margem do relatório de orçamentos); "Perguntar" deixa quem atualiza escolher; "Nunca" mantém os custos gravados. No SAX desktop vale também na finalização.' },
	desconto_vendedor_maximo: { tipo: 'percentual', min: 0, max: 100, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Desconto máximo do vendedor (%)', ajuda: 'Percentual de desconto que o vendedor pode dar em cada item sem autorização, com "Limitar o desconto do vendedor" ligado (ex.: 3). Com zero, qualquer desconto além dos automáticos precisa de autorização para finalizar. (Só no SAX Web e no aplicativo.)' },
};
// Vendas > Contratos (cad_orca TIPO 4): CadOrcamentos.pas Tag 4, u_consultacontrato.pas e o aviso de vencimento (Funcoes.pas)
const SO_DESKTOP_CONTRATOS = ' (Só no SAX desktop: o SAX Web não usa este parâmetro.)';
const CONTRATOS_SISTEMA = {
	PARCELA_PROPORCIONAL_CONTRATO: { ...SN, rotulo: 'Parcela proporcional no contrato', ajuda: 'Com "Sim", a primeira e a última parcela do contrato são proporcionais aos dias do período (valor do contrato / 30 × dias; cheia a partir de 30 dias), contados pelo "dia limite" do contrato. Com "Não", toda parcela tem o valor do contrato e a gravação confere isso.' },
	PRAZO_AVISO_VENCIMENTO_CONTRATO: { tipo: 'numero', min: 0, max: 365, rotulo: 'Prazo do aviso de vencimento do contrato (dias)', ajuda: 'Quantos dias antes do fim da vigência o contrato aparece como "vencendo": selo na listagem de Contratos, filtro pronto "Vencendo no prazo de aviso" e, no SAX desktop, a janela de aviso ao entrar. Zero = 30 dias no SAX Web; no desktop, sem aviso.' },
	GERAR_CONTRATO_PEDAGOGICO_LEAD: { ...SN, rotulo: 'Contrato pedagógico só pelo lead', ajuda: `Com "Sim", o botão Novo da consulta de contratos fica desligado no desktop (o contrato pedagógico nasce do lead).${SO_DESKTOP_CONTRATOS}` },
	PERMITIR_FATURAR_CONTRATOS_VENC: { ...SN, rotulo: 'Permitir faturar contrato vencido', ajuda: `Deixa faturar um contrato com a vigência vencida.${SO_DESKTOP_CONTRATOS}` },
};
const CONTRATOS_EMPRESA = {
	CRIAR_PARCELA_APROVAR_CONTRATO: { ...SN, rotulo: 'Criar os títulos a receber ao aprovar o contrato', ajuda: 'Com "Sim", aprovar o contrato (Vendas > Contratos > Mais ações > Aprovar) gera um título a receber para cada parcela, sem repetir os que já existem. Também vale para a renovação com "gerar os títulos". Com "Não", aprovar não gera títulos.' },
	CANCELAMENTO_CONTRATO_SAXWEB: { ...SN, rotulo: 'Enviar o cancelamento de contrato ao SAXWEB antigo', ajuda: `Integração legada do cancelamento de contrato.${SO_DESKTOP_CONTRATOS}` },
	INTEGRAR_CONTRAT_OPORTUN_SAXWEB: { ...SN, rotulo: 'Integrar contratos e oportunidades com o SAXWEB antigo', ajuda: `Envio de contratos e oportunidades ao SAXWEB antigo (integração legada).${SO_DESKTOP_CONTRATOS}` },
};
const FATURAMENTOS_SISTEMA = {
	EXIBIR_NOME_CLI_FOR_GERENC: { tipo: 'lista', opcoes: { R: 'Razão social', F: 'Nome fantasia', RF: 'Razão social e fantasia', FR: 'Fantasia e razão social' }, rotulo: 'Nome do cliente/fornecedor nos faturamentos', ajuda: 'Qual nome aparece na listagem e na prévia das notas: a razão social (ou o nome do cliente), o nome fantasia (ou o apelido), ou os dois, nessa ordem.' },
	MIDIA_OBRIGATORIA_FATURAMENTO: { ...SN, rotulo: 'Avisar faturamento sem mídia', ajuda: 'Na nota com comissão, avisa se a mídia não foi informada (não impede gravar). (Só no SAX desktop.)' },
	CAMPANHA_OBRIGATORI_FATURAMENTO: { ...SN, rotulo: 'Avisar faturamento sem campanha', ajuda: 'Na nota com comissão, avisa se a campanha não foi informada. (Só no SAX desktop.)' },
	EVENTO_OBRIGATORIO_FATURAMENTO: { ...SN, rotulo: 'Avisar faturamento sem evento', ajuda: 'Na nota com comissão, avisa se o evento não foi informado. (Só no SAX desktop.)' },
	ATUALIZAR_NCM_PRODUTO: { ...SN, rotulo: 'Atualizar o NCM do produto ao importar XML', ajuda: 'Na entrada por XML, troca o NCM do cadastro do produto pelo NCM da nota do fornecedor. (Só no SAX desktop: o SAX Web não importa XML.)' },
	ATUALIZAR_COD_BARRAS_PRODUTO: { ...SN, rotulo: 'Atualizar o código de barras ao importar XML', ajuda: 'Na entrada por XML, grava o código de barras da nota no produto. (Só no SAX desktop.)' },
	GERA_REFERENCIA_CODIGO_BARRAS: { ...SN, rotulo: 'Gerar referência pelo código de barras', ajuda: 'Na importação de XML, cria uma referência do produto com o código de barras. (Só no SAX desktop.)' },
	// Nota de saída manual (SAX desktop VENDAS/NF.pas; SAX Web POST /faturamentos/saida, docs/faturamento_saida/02_nota_saida_manual.md)
	BLOQUEAR_GRUPO: { ...SN, rotulo: 'Bloquear a venda pela rede/grupo do cliente', ajuda: 'Com "Sim", o bloqueio de venda do cliente considera também os outros clientes da mesma rede/grupo (títulos vencidos, limite de crédito). Vale no faturamento do pedido e na nota de saída de venda, no SAX desktop e no SAX Web; quem tem a permissão "Liberar venda" (031.08 na nota, 017.21 no pedido) libera.' },
};
const FATURAMENTOS_EMPRESA = {
	SERVICO_PADRAO_IMPORTACAO_XML: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Serviço padrão na importação de XML (código)', ajuda: 'Serviço usado nos itens de serviço da nota importada por XML. (Só no SAX desktop.)' },
	IMPORTAR_MODALIDADE_FRETE_XML: { ...SN, rotulo: 'Importar a modalidade de frete do XML', ajuda: 'Usa a modalidade de frete da nota importada; com "Não", vale o frete padrão da empresa. (Só no SAX desktop.)' },	// Faturar pedido de venda (SAX desktop VENDAS/FuncoesVendas.pas Faturar; SAX Web POST /pedidos_venda/:id/faturar, docs/faturamento_saida/01_faturar_pedido.md)
	COBRANCA_FRETE: { tipo: 'lista', opcoes: { 0: 'Frete, seguro, outras despesas, ST, IPI e ICMS recolhido na 1ª parcela', 1: 'Parcelas iguais (nada vai só na 1ª)', 2: 'Frete na 1ª parcela', 3: 'Outras despesas na 1ª parcela', 4: 'Seguro na 1ª parcela', 5: 'ST, IPI e ICMS recolhido na 1ª parcela' }, padrao: '0', rotulo: 'Cobrança do frete e das despesas nas parcelas', ajuda: 'Ao faturar um pedido, quando o total da nota é diferente da soma das parcelas do pedido (faturamento parcial ou impostos recalculados), as parcelas são refeitas: o que este parâmetro indica vai inteiro na 1ª parcela e o resto é dividido igualmente, com os centavos na última. Com o total igual, valem os valores das parcelas do pedido. Na nota de saída manual, vale para as parcelas geradas pela forma de pagamento. Vale no SAX desktop e no SAX Web.' },
	RECALC_VENCTO: { ...SN, rotulo: 'Recalcular o vencimento das parcelas ao faturar', ajuda: 'Ao faturar um pedido com transação que manda atualizar o vencimento das parcelas, os vencimentos do pedido avançam os dias passados desde o cadastro do pedido. Vale no SAX desktop e no SAX Web.' },
	FATURAR_ITENS_VALOR_ZERO: { ...SN, vazioSim: true, rotulo: 'Faturar itens com valor zero', ajuda: 'Com "Não", o faturamento do pedido e a nota de saída (menos a complementar) recusam produto com valor (quantidade × unitário − desconto) zerado. Vale no SAX desktop e no SAX Web.' },
	CUSTO_ZERADO: { ...SN, vazioSim: true, rotulo: 'Permitir produto com custo médio zero na nota de saída', ajuda: 'Com "Não", a nota de saída (menos devolução e complementar) não é gravada com produto de custo médio zero, e a mensagem lista os produtos. Com "Sim" (ou em branco), grava e avisa. Vale no SAX desktop e no SAX Web (nota de saída manual).' },
	SOLICITA_CONFIRMACAO_VENDA: { ...SN, rotulo: 'Pedir confirmação antes de gravar a nota', ajuda: 'Pergunta "Deseja gravar?" antes de gravar a nota. (Só no SAX desktop: no SAX Web a nota de saída mostra a prévia com os totais e só grava no botão Salvar.)' },
	RECALC_TRIBUTOS: { ...SN, vazioSim: true, rotulo: 'Recalcular os impostos ao faturar o pedido', ajuda: 'Com "Sim", os impostos da nota são calculados pelas regras fiscais da transação. Com "Não", os CSTs e as alíquotas gravados nos itens do pedido são usados como impostos digitados (itens sem CST no pedido seguem as regras). Vale no SAX desktop e no SAX Web.' },
};

// PPCP (produção): todos ficam em principal.parametros (aba PCP da tela de parâmetros do desktop).
// PRODUCAO_SEM_OPERACAO e ENTRADA_AUTOMATICA_PRODUCAO são gravados pelo desktop como 'True'/'False' (texto):
// "valores" diz o que gravar para Sim/Não; a tela continua trabalhando com S/N.
const SN_TEXTO = { tipo: 'sn', valores: { S: 'True', N: 'False' } };
const SO_DESKTOP_PPCP = ' (Só no SAX desktop: o SAX Web ainda não faz esta parte da produção.)';
const PPCP_SISTEMA = {
	COD_PROD_PRODUCAO: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Código de barras / nº do fabricante', 2: 'Identificação 1', 3: 'Identificação 2', 4: 'Referência' }, rotulo: 'Buscar o produto na produção por', ajuda: `Por qual código o produto é procurado e mostrado nas telas de produção do desktop (ordem de produção, ajuste de empenho, ferramentas). Com "Referência", a ordem de produção guarda também a referência do produto — no SAX desktop e no SAX Web (na web, a primeira referência do produto). A busca do produto nas telas do SAX Web procura por qualquer um desses códigos.` },
	SETOR_PRODUTO_ACABADO_PCP_ID: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Setor do produto acabado (código)', ajuda: 'Setor de estoque onde o produto fabricado dá entrada. Já vem preenchido em toda ordem de produção nova (no SAX desktop e no SAX Web). Zero = nenhum; o setor precisa ser escolhido na ordem.' },
	REPETIR_COD_PRODUCAO: { ...SN, rotulo: 'Permitir repetir o código da produção', ajuda: 'Com "Não", duas ordens de produção não podem ter o mesmo código de produção: o código digitado que já existe é recusado. O código em branco é sempre automático (o número da ordem, ou o próximo livre). Vale no SAX desktop e no SAX Web (Ordens de produção > Nova ordem / Editar, Gerador de OPs e ordem com o saldo).' },
	PRODUCAO_SEM_OPERACAO: { ...SN_TEXTO, rotulo: 'Encerrar a ordem com operações em aberto', ajuda: `Com "Sim", a ordem de produção pode ser encerrada mesmo com operações (etapas do roteiro) ainda não finalizadas. Com "Não", o encerramento é recusado até todas as operações estarem finalizadas (e a ordem sem operações não é encerrada). Vale no SAX desktop e no SAX Web (PPCP > Ordens de produção > Encerrar ordem).` },
	ENCERRA_OPERACAO_NA_PRODUCAO: { ...SN, rotulo: 'Ao encerrar a ordem, finalizar as operações em aberto', ajuda: `Ao encerrar a ordem de produção, marca como finalizadas as operações que ficaram em aberto. Só age com "Ao iniciar a próxima operação, finalizar as anteriores" ligado. Vale no SAX desktop; no SAX Web o encerramento da ordem sempre finaliza as operações em aberto (como o desktop faz ao final do encerramento).` },
	CALC_CUSTO_MEDIO_ORDEM_PRODUC: { tipo: 'lista', opcoes: { PERGUNTAR: 'Perguntar', ALTERAR_AUTOMATICAMENTE: 'Alterar automaticamente', NAO_ALTERAR: 'Não alterar' }, rotulo: 'Custo médio do produto fabricado', ajuda: `Ao dar entrada do produto acabado no estoque (encerramento da ordem), se o custo médio do produto é recalculado pelo custo da produção: sempre, nunca ou perguntando a cada vez. No encerramento parcial, "Perguntar" não altera. Vale no SAX desktop e no SAX Web (Ordens de produção > Encerrar ordem); no encerramento automático ao finalizar a última operação, "Perguntar" não altera.` },
	INFORMA_UTILIZADO_AJUSTE_EMPENH: { ...SN, rotulo: 'Quantidade utilizada obrigatória no ajuste de empenho', ajuda: `Com "Sim", a ordem de produção só é encerrada com a quantidade utilizada preenchida em todos os componentes; com "Não", basta um componente com quantidade prevista e utilizada. No SAX Web, em PPCP > Ajuste de empenho, é só um aviso (o ajuste pode ser gravado aos poucos durante a produção) e no encerramento (Ordens de produção > Encerrar ordem) é obrigatório. No SAX desktop vale ao gravar o ajuste de empenho, que o encerramento obriga a abrir.` },
	LOTE_OBRIGATORIO: { ...SN, rotulo: 'Lote/série obrigatório no ajuste de empenho', ajuda: `Com "Sim", no SAX Web (PPCP > Ajuste de empenho) o componente que controla lote/série e tem quantidade utilizada ou perdida só é gravado com os lotes/séries informados, somando o utilizado + o perdido (escolhidos entre os lotes com saldo no setor do componente). Com "Não", os lotes podem ficar em branco no ajuste: no encerramento valem os lotes informados no ajuste ou, sem eles, os mais antigos com saldo no setor. No SAX desktop a conferência deste parâmetro no ajuste de empenho não age (olha uma coluna errada da grade), e o ajuste é gravado mesmo sem lote.` },
	CORES: { tipo: 'numero', min: 0, max: 999, rotulo: 'Estilo das grades do desktop', ajuda: 'Com 1, as grades das telas do SAX desktop (entre elas a do ajuste de empenho) usam o estilo moderno; com outro valor, o estilo clássico. Só muda a aparência. (Só no SAX desktop: o SAX Web tem um visual único.)' },
	IMPRAUTOMATICA: { ...SN, rotulo: 'Imprimir automaticamente', ajuda: 'Imprime o documento ao gravar nas telas do SAX desktop que leem este parâmetro. No cadastro de produção (ordem de produção) do desktop a impressão ao gravar está desligada no próprio programa; no SAX Web a ordem nunca é impressa sozinha: a confirmação de "Salvar" oferece o botão "Imprimir relatório". (Só no SAX desktop.)' },
	// DIRIMPR_PCP (pasta/impressora da produção, campo binário) fica só no desktop: não entra no catálogo
	CONFIGIMPR_PCP: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Configuração da impressão da produção', ajuda: 'Número da configuração de impressão usada pela impressão automática da ordem de produção no SAX desktop (hoje desligada no programa). (Só no SAX desktop.)' },
};

// PPCP > Operações/Apontamentos (u_consultaoperacao.pas, u_cadastrooperacao.pas e u_dm_operacao.pas do desktop; no SAX Web
// o apontamento direto, o aplicativo e o apontamento em lote do painel, todos pelo serviço services/ppcp/apontamento.js).
// Todos em principal.parametros (aba PCP da tela de parâmetros do desktop).
const PPCP_APONTAMENTO_SISTEMA = {
	ORDENACAO_APONTAMENTO_OPER: { ...SN, rotulo: 'Operação ordenada no apontamento', ajuda: 'Com "Sim", uma operação só pode ser iniciada ou apontada depois que as operações anteriores da mesma ordem de produção (as de prioridade menor no roteiro) estiverem finalizadas: o apontamento direto, o aplicativo e o apontamento em lote do painel do SAX Web recusam e mostram quais operações faltam. Entradas e pausas não são barradas. No SAX desktop o campo fica na aba PCP dos parâmetros, mas o apontamento do desktop não confere a ordem.' },
	FATURAR_ENCERRAR_FINALIZAR_OP: { ...SN, rotulo: 'Encerrar a ordem ao finalizar a última operação', ajuda: 'No apontamento do SAX Web (apontamento direto, aplicativo e apontamento em lote do painel de operações), quando a última operação em aberto de uma ordem de produção é finalizada, a ordem é encerrada sozinha (com a entrada do produto acabado e a baixa dos componentes, como no botão Encerrar). No SAX desktop este campo fica oculto e não muda nada.' },
	APONTA_MAIS_QUE_OP: { ...SN, rotulo: 'Apontar mais que a quantidade da ordem', ajuda: 'Com "Não", o apontamento de uma operação não aceita quantidade produzida maior que a da ordem de produção nem maior que o total que deu entrada na operação. Vale no SAX desktop e no SAX Web (apontamento direto e aplicativo). No apontamento em lote do painel, o fim aponta como produzido só o que falta (entradas menos o já produzido).' },
	ENTRADA_AUTOMATICA_PRODUCAO: { ...SN_TEXTO, rotulo: 'Entrada automática na operação', ajuda: 'Ao ler o código de barras de uma operação sem entrada, lança sozinho a entrada com a quantidade da ordem de produção, sem o operador precisar lançá-la antes de apontar. Vale no SAX desktop e no SAX Web (apontamento direto e aplicativo). O apontamento em lote do painel lança essa entrada sempre que a operação não tem nenhuma.' },
	ENTRADA_AUTO_CODIGO_BARRA: { ...SN, rotulo: 'Apontar a saída ao ler o código de barras', ajuda: `Ao ler o código de barras de uma operação, já lança o apontamento com toda a quantidade a produzir (início e fim no mesmo momento) e abre o apontamento direto nessa parte.${SO_DESKTOP_PPCP}` },
	PROXIMA_OPERACAO_AUTOMATICA: { ...SN, rotulo: 'Ao finalizar uma operação, iniciar a próxima', ajuda: 'Quando uma operação da ordem de produção é finalizada, a operação seguinte do roteiro passa sozinha para "em andamento", com início no mesmo momento. Vale no SAX desktop e no SAX Web (apontamento direto, aplicativo e apontamento em lote do painel de operações).' },
	ENCERRA_OPERACAO_ANTERIOR: { ...SN, rotulo: 'Ao iniciar a próxima operação, finalizar as anteriores', ajuda: 'Junto com "Ao finalizar uma operação, iniciar a próxima": ao iniciar a operação seguinte, finaliza as operações anteriores da mesma ordem que ainda estavam em aberto (mesmo as não iniciadas ou pausadas). Sozinho, não faz nada. Vale no SAX desktop e no SAX Web (apontamento direto, aplicativo e apontamento em lote do painel de operações).' },
	GERAR_CONTA_PAGAR_APONTAMENTO: { tipo: 'lista', opcoes: { N: 'Não gerar', A: 'Gerar automaticamente', I: 'Gerar informando os dados do pagamento' }, rotulo: 'Conta a pagar no apontamento de terceiros', ajuda: 'Quando a operação é feita por uma célula de trabalho externa (terceirizada), o apontamento gera a conta a pagar do fornecedor: valor da unidade produzida (combinado com o fornecedor para a operação ou o do produto) vezes a quantidade apontada. "Automaticamente" grava a conta sozinha; "informando os dados" abre o lançamento para completar. Com valor zero, só avisa. No SAX Web a conta é gravada na empresa da ordem de produção, com o tipo de pagamento padrão dessa empresa (no desktop, sempre a empresa 1); no apontamento em lote do painel, o fornecedor é o da entrada da operação.' },
	EXIBE_CRONOMETRO_APONTAMENTO: { ...SN, rotulo: 'Mostrar o cronômetro no apontamento', ajuda: `Mostra o cronômetro do tempo da operação no apontamento por lote do desktop.${SO_DESKTOP_PPCP}` },
};

const ESTOQUE_EMPRESA = {
	ESTOQUE_ZERADO: { tipo: 'sn', vazioSim: true, rotulo: 'Permitir estoque negativo', ajuda: 'Com "Não", nenhuma saída de estoque pode deixar o saldo de um produto negativo no setor: o SAX Web recusa a gravação (nota de saída, acerto de estoque, baixa de componentes no lote de montagem e no encerramento da produção) mostrando o produto, o setor e o saldo, e o SAX desktop bloqueia vendas, separação de pedidos, faturamentos e estornos de produção com "Estoque real insuficiente". No SAX desktop, nas requisições e transferências entre setores, quem tem a permissão "Efetuar com estoque insuficiente na origem" (053.07) passa mesmo assim. Com "Sim" (ou em branco), a saída é gravada e o saldo pode ficar negativo. No SAX desktop fica em Empresa > Parâmetros > Contratos/O.S./Orçamento de venda > Estoque negativo.' },
	DECIMAL_PROD_QTDE_COMPRAS: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais da quantidade nas compras', ajuda: 'Casas decimais das quantidades nas notas de compra desta empresa (transação do tipo Compra), quando a transação não define as suas (Transações > Casas decimais da quantidade). No SAX desktop e no SAX Web (nota de entrada e aplicativo), a quantidade digitada aceita no máximo estas casas e a quantidade gravada no movimento de estoque, já convertida para a unidade base do produto (quantidade × fator da unidade), é arredondada com elas. Unidade não fracionável (cadastro do produto) aceita só número inteiro.' },
	DECIMAL_PROD_QTDE_VENDAS: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais da quantidade nas vendas', ajuda: 'Casas decimais das quantidades nas notas de venda desta empresa (transação do tipo Venda), quando a transação não define as suas. A quantidade digitada aceita no máximo estas casas e a quantidade gravada no movimento de estoque (já na unidade base do produto) é arredondada com elas, no SAX desktop e no SAX Web.' },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda} Nas notas de transações que não são de compra nem de venda (devolução, transferência, outras), sem casas definidas na transação, é o número de casas da quantidade digitada e da quantidade gravada no movimento de estoque (na unidade base do produto), no SAX desktop e no SAX Web. Em Compras > Estoque > Movimentação de estoque (SAX Web) e na consulta Produtos nos setores do desktop, as quantidades (grids, indicadores, gráficos e exportação) aparecem com até estas casas (no SAX Web vale a empresa escolhida no filtro da tela ou, sem ela, a do login; sem o parâmetro preenchido, 3 casas).` },
};

// Colaboradores (cadastro de usuários) e acesso: principal.parametros (Parâmetros do sistema > Geral do desktop)
const COLABORADORES_SISTEMA = {
	EXPIRA_SENHA: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Senha inicial já vencida há (dias)', ajuda: 'Colaborador novo começa com a senha em branco e a data da última troca de senha recuada este número de dias, para que a senha já nasça vencida. No SAX Web, a senha em branco sempre exige a troca no primeiro acesso, antes de entrar. No desktop o campo se chama "Expirar senha em (dias)".' },
	EXIGIR_TROCA_SENHA_DIAS: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Exigir troca de senha a cada (dias)', ajuda: 'Depois deste número de dias da última troca, a senha vence: no login (SAX Web, aplicativo e desktop) o colaborador é levado a criar uma senha nova antes de entrar. Zero desliga o vencimento por prazo.' },
	ATIVAR_SENHAS_FORTES: { ...SN, rotulo: 'Exigir senhas fortes', ajuda: 'Na troca de senha (pelo próprio colaborador ou pelo supervisor), a senha nova precisa ter 8 ou mais caracteres, pelo menos 1 número e pelo menos 1 caractere especial (como ! @ # $ %). Com "Não", qualquer senha não vazia é aceita.' },
	BLOQUEAR_ACESSO_SENHA_ERRADA: { ...SN, rotulo: 'Bloquear o acesso após 5 senhas erradas', ajuda: 'Depois de 5 tentativas de login com a senha errada, o colaborador fica bloqueado por 60 minutos (SAX Web, aplicativo e desktop contam juntos). Um supervisor pode liberar antes em Colaboradores > Mais ações > Desbloquear senha incorreta. Entrar com a senha certa zera a contagem.' },
	ATIVAR_DROPSHIP: { ...SN, rotulo: 'Ativar dropship', ajuda: 'Libera no cadastro de colaboradores e de produtos do desktop as marcas e os fornecedores de dropship (venda com entrega pelo fornecedor). (Só no SAX desktop: o cadastro de colaboradores do SAX Web não tem este campo.)' },
};

// Preços e margens: principal.parametros (Parâmetros do sistema do desktop). Ver Compras / Estoque > Custos e
// preços > Níveis de margem e Margens adicionais
const PRECOS_SISTEMA = {
	CALCULO_PONTO_EQUILIBRIO: { tipo: 'lista', opcoes: { 'MARGEM ADICIONAL E MARGEM DE LUCRO': 'Margem adicional e margem de lucro sobre o preço de venda', 'APENAS MARGEM ADICIONAL': 'Margem adicional e margem de lucro sobre o custo' }, rotulo: 'Cálculo do preço de venda pelas margens', ajuda: 'Como o cadastro de produtos e as grades do SAX desktop calculam o preço de venda a partir do custo médio, da margem adicional (soma das margens adicionais) e da margem de lucro do nível. "Sobre o preço de venda" (padrão): as duas margens são percentuais do preço final, que fica custo ÷ (1 − (margem adicional + margem de lucro) ÷ 100); por exemplo, custo R$ 60,00 com 10% + 30% dá R$ 100,00. "Sobre o custo" (no desktop, "Apenas margem adicional"): a margem adicional é somada ao custo e a margem de lucro é aplicada sobre o custo já com a margem adicional. Nas duas formas, o ponto de equilíbrio (preço que só cobre o custo e a margem adicional) é custo ÷ (1 − margem adicional ÷ 100). O SAX Web usa a forma escolhida no cadastro de produtos e no de grades (como o desktop) e calcula preços no Desbloqueio de produtos sempre sobre o preço de venda, como o recálculo do desktop; o ponto de equilíbrio é gravado em toda tabela recalculada.' },
	CALCULO_MARGEM_PRODUTO_VENDA: { tipo: 'lista', opcoes: { NAO_CALCULAR: 'Não calcular', CALCULAR_LBC: 'Calcular sobre o custo (LBC)', CALCULAR_LBV: 'Calcular sobre a venda (LBV)' }, rotulo: 'Margem do produto nos orçamentos de venda', ajuda: 'Nos orçamentos de venda do SAX desktop, mostra a margem de lucro de cada produto e a margem total do orçamento, já descontada a margem adicional, calculada sobre o custo (LBC) ou sobre o preço de venda (LBV). Só aparece para quem tem a permissão "Visualizar margem do produto" (017.76). "Não calcular" esconde as margens. (Só no SAX desktop: a tela de vendas do SAX Web não mostra a margem.)' },
	ATUALIZAR_PRECO_PADRONIZADO: { ...SN, rotulo: 'Atualizar o preço dos padronizados', ajuda: 'Quando o preço de um produto muda numa tabela de preços (cadastro de produtos, reajuste de preços), os padronizados (listas de produtos prontas para a venda) que têm esse produto nessa tabela passam a usar o preço novo e o valor total do padronizado é recalculado; o desconto do item segue o parâmetro "Atualizar desconto do padronizado". Com "Não", os padronizados mantêm o preço gravado. (Por enquanto só no SAX desktop: o SAX Web já calcula e grava preços no Desbloqueio de produtos e no cadastro de produtos, mas ainda não atualiza os padronizados.)' },
	INDICE: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Índice financeiro dos produtos indexados', ajuda: 'Valor do índice (ex.: cotação de uma moeda) dos produtos marcados como indexados no cadastro. Nesses produtos o custo e os preços ficam gravados divididos pelo índice e são multiplicados por ele na venda; o Desbloqueio de produtos usa o índice para chegar ao custo novo da última compra. Na estrutura (composição) do cadastro de produtos, o custo do componente indexado é multiplicado pelo índice, e o custo pela composição de um produto indexado é gravado dividido por ele. Com 0, nenhum produto é corrigido.' },
	ATUALIZAR_CUSTO_MEDIO_SERVICO: { ...SN, rotulo: 'Custo dos compostos pelo serviço do SAX', ajuda: 'Quando o custo de uma matéria-prima muda (nota de entrada, Desbloqueio de produtos com "ajustar também os compostos", "Atualizar custo pela composição" no cadastro de produtos), o custo dos produtos que a usam na composição é recalculado. Com "Sim", o recálculo fica numa fila para o serviço do SAX desktop fazer depois (mais rápido para quem grava); com "Não", é feito na hora, pelo SAX Web ou pelo desktop.' },
};

// Preços e margens: principal.empresas (Empresa > Parâmetros do desktop), usados no custo da compra
const PRECOS_EMPRESA = {
	DECIMAL_PROD_UNIT_COMPRAS: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais do valor unitário nas compras', ajuda: 'Casas decimais dos valores unitários nas notas de entrada e no custo dos produtos desta empresa, quando a transação não define as suas. O Desbloqueio de produtos mostra o custo novo com elas.' },
	DECIMAL_PROD_QTDE_COMPRAS: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais da quantidade nas compras', ajuda: 'Casas decimais das quantidades nas notas de entrada desta empresa, quando a transação não define as suas.' },
	REGIME_TRIBUT: { tipo: 'lista', opcoes: { N: 'Normal', S: 'Simples Nacional', SE: 'Simples Nacional com excesso de sublimite' }, rotulo: 'Regime tributário', ajuda: 'Regime tributário da empresa. No custo da compra (nota de entrada e Desbloqueio de produtos), o ICMS da nota só é descontado do custo no regime Normal, e só quando a transação manda subtrair o ICMS.' },
	TIPO_DESC_TRIBUT: { tipo: 'lista', opcoes: { I: 'Desconto antes dos impostos (sobre o valor líquido)', E: 'Desconto depois dos impostos (sobre o valor cheio)' }, rotulo: 'Desconto e o IPI no custo da compra', ajuda: 'Como o desconto do item entra no cálculo do IPI no custo da compra (nota de entrada e Desbloqueio de produtos): sobre o valor já com desconto ou sobre o valor cheio.' },
};

const SO_BAIXA_RECEBER_DESKTOP = ' (Só no SAX desktop: a baixa do SAX Web ainda não usa este parâmetro.)';
const NA_BAIXA_WEB = ' Vale na baixa de recebimentos do SAX desktop e do SAX Web (Financeiro > Recebimentos > Baixar).';
const RECEBER_SISTEMA = {
	TIPO_PGTO_COMIS: { tipo: 'lista', opcoes: { F: 'Por faturamento (uma comissão por nota)', P: 'Por parcela (uma comissão por parcela a receber)' }, rotulo: 'Comissão gerada por', ajuda: 'Se cada vendedor tem uma comissão por nota faturada ou uma por parcela do contas a receber. Nos recebimentos, define quando a comissão é liberada: por parcela, conforme cada parcela é recebida; por faturamento, só quando a nota inteira é recebida. Vale na baixa e no estorno de recebimentos do SAX desktop e do SAX Web. O mesmo parâmetro aparece no assunto Comissões.' },
	// As opções dependem de TIPO_PGTO_COMIS (opcoesPor): o desktop grava a posição do item na lista, e a de "por faturamento"
	// tem 4 itens, então lá o "Manual" fica gravado como ACC. A combinação que o desktop não grava (F + M) responde 422.
	LIBER_COMIS: {
		tipo: 'lista', rotulo: 'Liberação da comissão',
		opcoes: { AF: 'Ao faturar', AP: 'Ao receber', AC: 'Ao compensar os cheques', ACC: 'Ao compensar cheques e cartões (por parcela) ou manual (por faturamento)', M: 'Manual (só por parcela)' },
		opcoesPor: {
			campo: 'TIPO_PGTO_COMIS',
			valores: {
				F: { AF: 'Ao faturar', AP: 'Ao receber todas as parcelas do faturamento', AC: 'Ao compensar todos os cheques que pagaram o faturamento', ACC: 'Manual (pelo Gerenciador de comissões)' },
				P: { AF: 'Ao faturar', AP: 'Ao receber a parcela', AC: 'Ao compensar os cheques que pagaram a parcela', ACC: 'Ao compensar os cheques e cartões que pagaram a parcela', M: 'Manual (pelo Gerenciador de comissões)' },
			},
		},
		ajuda: 'Quando a comissão fica liberada para gerar o pagamento ao vendedor no Gerenciador de comissões. "Ao receber" libera na baixa do título e bloqueia de novo no estorno; "ao compensar" faz o mesmo, mas na baixa com cheque espera o depósito do cheque ser conciliado; "ao compensar cheques e cartões" (só por parcela) espera também a conciliação do cartão (no SAX Web, a baixa com cheque ou cartão de título com comissão, nesse caso, ainda é feita no SAX desktop); "ao faturar" já nasce liberada; "manual" só libera pelo Gerenciador de comissões. Na comissão por faturamento, a opção manual fica gravada com o código ACC, como no SAX desktop.',
	},
	AVISAR_ULT_REC: { ...SN, rotulo: 'Avisar o último recebimento em aberto do cliente', ajuda: `Na baixa, avisa quando o título é o último em aberto do cliente.${SO_BAIXA_RECEBER_DESKTOP}` },
	DESTACAR_TITULO_VENCIMENTO: { ...SN, rotulo: 'Destacar títulos vencidos na consulta', ajuda: 'Pinta de vermelho os títulos vencidos e de amarelo os que vencem hoje na consulta de recebimentos do SAX desktop. No SAX Web a situação (vencido, vence hoje, a vencer) aparece sempre na coluna de vencimento.' },
	DESC_MAX_RECEB: { tipo: 'numero', min: 0, max: 100, rotulo: 'Desconto máximo na baixa (%)', ajuda: `Maior desconto, em % do valor do título, que pode ser dado na baixa sem a permissão "Descontos acima do máx. (Baixa)" (102.17). Zero bloqueia o desconto para quem não tem essa permissão. Para dar qualquer desconto é preciso também "Conceder Desconto na Baixa de Recebimento" (102.25).${NA_BAIXA_WEB}` },
	DESCONTO_TOTAL_BAIXA: { ...SN, rotulo: 'Permitir desconto total na baixa', ajuda: `Mostra na baixa de vários títulos um campo de desconto sobre o total, rateado entre eles.${SO_BAIXA_RECEBER_DESKTOP}` },
	ATUAL_DATA_RECEB: { ...SN, rotulo: 'Vencimento do saldo da baixa parcial = data da baixa', ajuda: `Na baixa parcial, o título com o saldo fica com o vencimento na data da baixa ("Sim") ou mantém o vencimento original ("Não").${NA_BAIXA_WEB}` },
	CAMPO_CREDITO_BAIXA_RECEBER: { tipo: 'lista', opcoes: { C: 'Crédito do cliente', T: 'Troco' }, rotulo: 'Valor recebido a mais vira', ajuda: `Quando o valor informado na baixa passa do valor a receber, a diferença já vem como crédito do cliente ou como troco (o usuário pode trocar). Gerar crédito exige a permissão "Permitir Gerar Crédito para o Cliente na baixa" (102.37); sem ela, a diferença só sai como troco.${NA_BAIXA_WEB}` },
	CREDITO_OUTRO_CLIENTE_FORNECEDO: { ...SN, rotulo: 'Usar crédito de outro cliente/fornecedor na baixa', ajuda: `Permite baixar o título usando o crédito de outro cliente (recebimentos) ou de outro fornecedor (pagamentos: botão "Outro fornecedor" na janela de baixa). Com "Não", só o crédito do próprio cliente ou fornecedor do título.${NA_BAIXA_WEB}` },
	CONCILIACAO_BAIXA: { ...SN, rotulo: 'Baixa já conciliada', ajuda: `Já vem marcada na baixa a opção "Conciliar": sem caixa aberto, o lançamento na conta nasce conciliado na data da baixa (sem passar pela conciliação bancária).${NA_BAIXA_WEB}` },
	EMPRESA_CHEQUE_DESCONTADO: { ...SN, rotulo: 'Informar a empresa de depósito do cheque', ajuda: `Na entrada dos cheques recebidos na baixa, mostra a empresa em que o cheque será depositado.${NA_BAIXA_WEB}` },
	ARMAZENAR_CHEQUES_TEMPORARIO: { ...SN, rotulo: 'Guardar os cheques digitados antes de baixar', ajuda: `Guarda os cheques digitados na baixa para recuperá-los se a baixa for interrompida.${SO_BAIXA_RECEBER_DESKTOP}` },
	FOCAR_RECEB: { tipo: 'lista', opcoes: { C: 'Cheques', D: 'Dinheiro', V: 'Valor' }, rotulo: 'Campo que recebe o foco na baixa', ajuda: `Em qual campo a tela de baixa do desktop começa.${SO_BAIXA_RECEBER_DESKTOP}` },
	UTILIZA_MULTIPLAS_MOEDAS: { ...SN, rotulo: 'Usar várias moedas nos títulos', ajuda: 'Mostra no cadastro do título a moeda, o índice e o valor convertido (só no SAX desktop: o SAX Web lança os títulos em reais). Na nota de saída (SAX desktop e SAX Web), com "Sim" a nota pode levar a moeda e o índice (cotação), gravados na nota e nos itens; com "Não", a moeda não é aceita.' },
};
const RECEBER_EMPRESA = {
	BLOQ_CRED_CLI: { ...SN, rotulo: 'Usar só o crédito liberado do cliente', ajuda: `Na baixa de títulos desta empresa, o crédito do cliente só pode ser usado até o valor liberado no cadastro dele (Crédito liberado), e não todo o saldo. Usar crédito exige a permissão 102.37.${NA_BAIXA_WEB}` },
	DOC_OBRIGATORIO: { ...SN, rotulo: 'DOC obrigatório no cartão', ajuda: `Na baixa com cartão, o número do comprovante (DOC) passa a ser obrigatório para os cartões das contas desta empresa. Com a integração XKEY Conciliação ativa e o cartão marcado para integrar, o DOC é sempre obrigatório.${NA_BAIXA_WEB}` },
	CODIGO_RECIBO_RECEBIMENTO: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Modelo do recibo de recebimento (código do relatório)', ajuda: 'Relatório personalizado usado no recibo do recebimento do SAX desktop nesta empresa. Zero usa o recibo padrão. O SAX Web emite o recibo em PDF no modelo próprio, com os dados da empresa e do cliente.' },
	RECIBO_BAIXA: { ...SN, rotulo: 'Emitir recibo ao baixar', ajuda: `Ao concluir a baixa, já abre o recibo do recebimento.${SO_BAIXA_RECEBER_DESKTOP} No SAX Web o recibo do recebimento sai pelo menu "Mais ações" do título; na baixa de pagamentos do SAX Web o parâmetro já vale (ver o assunto Contas a pagar).` },
	ENVIAR_RECIBO_EMAIL: { ...SN, rotulo: 'Enviar o recibo por e-mail ao baixar', ajuda: `Envia o recibo da baixa para o e-mail do cliente.${SO_BAIXA_RECEBER_DESKTOP}` },
	FATURAR_AO_RECEBER_PARCELA: { ...SN, rotulo: 'Faturar ao receber a parcela', ajuda: 'Libera no menu do título a ação "Gerar faturamento", que fatura o pedido quando a parcela é recebida. (Só no SAX desktop.)' },
	TIPO_EQUIFAX: { tipo: 'lista', opcoes: { 0: 'Automático', 1: 'Dado positivo', 2: 'Débito pendente' }, rotulo: 'Tipo Equifax dos títulos novos', ajuda: 'Como os títulos novos desta empresa são informados ao Equifax. (Só no SAX desktop.)' },
};

// Comissões (Vendas > Comissões > Gerenciador de comissões; desktop _Shared/Parametros.pas, aba "Comissão", e
// _Shared/CadEmpresa.pas). Os de cálculo valem no SAX desktop (faturamento e Gerador de comissões) e no motor de cálculo da
// API (services/vendas/comissao_calculo, "Recalcular pela regra"); os de liberação valem também na baixa e na conciliação.
const NO_CALCULO_DESKTOP = ' Vale no cálculo da comissão do SAX desktop (no faturamento e no Gerador de comissões), no Gerador de comissões do SAX Web (Vendas > Comissões, inclusive o "Recalcular" do Gerenciador de comissões) e no "Recalcular pela regra" de Gerenciador de comissões > Comissões por item.';
const MUDA_SO_NOVAS = ' Mudar este parâmetro só vale para as comissões geradas depois: as já geradas ficam como estão.';
const COMISSOES_SISTEMA = {
	TIPO_PGTO_COMIS: { ...RECEBER_SISTEMA.TIPO_PGTO_COMIS, ajuda: `Define se cada vendedor tem uma comissão por nota faturada (com o vencimento na data de saída) ou uma por parcela do contas a receber (com o vencimento da parcela, liberada conforme cada parcela é recebida; a baixa parcial divide a comissão e o cartão a divide por transação). Muda também as opções da liberação e do mês da faixa de valores. No Gerenciador de comissões, a base "venda/parcela" é o total da nota (por faturamento) ou o valor da parcela (por parcela).${MUDA_SO_NOVAS}` },
	LIBER_COMIS: { ...RECEBER_SISTEMA.LIBER_COMIS },
	LIBERAR_COMIS_REPASSE: { ...SN, rotulo: 'Cheque repassado conta como compensado', ajuda: 'Com a liberação "ao compensar", o cheque repassado a terceiros conta como compensado para liberar a comissão. Vale no SAX desktop e, no SAX Web, no repasse de cheques recebidos na baixa de pagamentos (o estorno bloqueia de novo) e na conciliação bancária; a comissão liberada aparece no Gerenciador de comissões.' },
	BASE_COMIS: {
		tipo: 'lista', rotulo: 'Base de cálculo da comissão de cada item',
		opcoes: { C: 'Custo médio', U: 'Último custo', V: 'Valor vendido', VJ: 'Valor vendido sem juros/acréscimos', RC: 'Rentabilidade (venda − custo médio)', RCJ: 'Rentabilidade sem juros (custo médio)', RU: 'Rentabilidade (venda − último custo)', RUJ: 'Rentabilidade sem juros (último custo)' },
		ajuda: `Sobre qual valor o % da regra de comissão é aplicado em cada item (já multiplicado pela quantidade). "Sem juros" tira o acréscimo do cliente e o da forma de pagamento; "rentabilidade" é o valor vendido menos o custo. A regra de comissão pode usar outra base.${NO_CALCULO_DESKTOP}`,
	},
	COMISSAO_VALOR_BRUTO_ITEM: { ...SN, rotulo: 'Calcular sobre o valor bruto do item', ajuda: `Com "Sim", a base usa o valor do item antes do desconto; com "Não", o valor com desconto. Também define o total do item mostrado em Gerenciador de comissões > Comissões por item.${NO_CALCULO_DESKTOP}` },
	COMIS_ORC: { tipo: 'lista', opcoes: { N: 'Sobre o faturamento', S: 'Sobre o pedido' }, rotulo: 'Comissão calculada sobre', ajuda: `Se a comissão é calculada na nota faturada ou já no orçamento/pedido (e levada à nota ao faturar). Sobre o pedido, os itens da comissão vêm do pedido: o Gerador de comissões do SAX Web começa no modo Pedidos (calcula os itens de cada pedido e leva às notas dele a parte faturada em cada uma) e, no modo Faturamentos, trata só as notas sem pedido e as devoluções; no SAX desktop, o parâmetro libera o Gerador de comissões sobre pedido. No Gerenciador de comissões do SAX Web, "Comissões por item" mostra os itens do pedido quando a comissão daquela nota foi gerada pelo pedido (vale o que está gravado em cada comissão, não este parâmetro); a alteração de um item do pedido vale para todas as notas do pedido.${NO_CALCULO_DESKTOP}${MUDA_SO_NOVAS}` },
	BASE_COMPART: { tipo: 'lista', opcoes: { D: 'Dividir a base entre os vendedores', R: 'Cada vendedor sobre a base inteira' }, rotulo: 'Venda com mais de um vendedor (sobre o faturamento)', ajuda: 'Na nota com mais de um vendedor comissionado, quem decide se a base é dividida entre eles ou repetida para cada um é a regra de comissão (campo "Base compartilhada" da regra; sem regra, a base é dividida). Este parâmetro só vale na devolução que considera a nota de origem, gravada pelo faturamento do SAX desktop: a comissão devolvida é proporcional à da nota de origem, com a base dividida (ou não) entre os vendedores conforme este parâmetro.' },
	BASE_PEDIDO_COMPART: { tipo: 'lista', opcoes: { D: 'Dividir a base entre os vendedores', R: 'Cada vendedor sobre a base inteira' }, rotulo: 'Venda com mais de um vendedor (sobre o pedido)', ajuda: 'Gravado pela tela de parâmetros do SAX desktop, mas nenhuma rotina de cálculo o lê: na comissão sobre o pedido, quem decide se a base é dividida entre os vendedores é a regra de comissão (sem regra, a base é dividida). Mantido aqui só para consulta.' },
	COMISSAO_PEDIDO_FATURAMENTO: { ...SN, rotulo: 'Buscar faturamentos de devolução no gerador sobre pedido', ajuda: `Com a comissão sobre o pedido, o Gerador de comissões sobre pedido também processa os faturamentos, para descontar as devoluções.${NO_CALCULO_DESKTOP}` },
	LIMIT_COMIS: { ...SN, rotulo: 'Limitar a comissão à base da nota', ajuda: 'No ajuste manual da comissão de cada item (Gerenciador de comissões > Comissões por item, no SAX Web e no SAX desktop), impede que a comissão do vendedor nos produtos (ou nos serviços) passe da base de cálculo dos itens menos a comissão dos outros vendedores nos mesmos itens. Com "Não", o limite é só a base dos itens.' },
	COMISSAO_POR_FAIXA_DE_VALOR: { ...SN, rotulo: 'Calcular a comissão por faixa de valores', ajuda: `Troca o % pela faixa de valores da regra de comissão, conforme o total vendido pelo vendedor no período. Depois de faturar, é preciso rodar o Gerador de comissões (SAX desktop ou Vendas > Comissões > Gerador de comissões do SAX Web) para atualizar os valores do mês: o Gerenciador de comissões (SAX desktop e SAX Web) avisa ao filtrar.${NO_CALCULO_DESKTOP}` },
	PERIODO_COMISSAO_FAIXA_VALORES: {
		tipo: 'lista', rotulo: 'Mês que soma a faixa de valores',
		opcoes: { DATA_LANCAMENTO: 'Data de lançamento', DATA_LIBERACAO: 'Data de liberação', DATA_PAGAMENTO: 'Data de pagamento (só por parcela)', DATA_VENCIMENTO: 'Data de vencimento (só por parcela)' },
		opcoesPor: {
			campo: 'TIPO_PGTO_COMIS',
			valores: {
				F: { DATA_LANCAMENTO: 'Data de lançamento', DATA_LIBERACAO: 'Data de liberação' },
				P: { DATA_LANCAMENTO: 'Data de lançamento', DATA_LIBERACAO: 'Data de liberação', DATA_PAGAMENTO: 'Data de pagamento', DATA_VENCIMENTO: 'Data de vencimento' },
			},
		},
		ajuda: `Qual data da comissão define o mês usado para somar o total do vendedor na faixa de valores (vale com a comissão por faixa de valores). Pagamento e vencimento só existem na comissão por parcela.${NO_CALCULO_DESKTOP}`,
	},
};
const COMISSOES_EMPRESA = {
	COBRANCA_FRETE: {
		tipo: 'lista', rotulo: 'Cobrança do frete e das despesas nas parcelas',
		opcoes: { 0: 'Todas as despesas na primeira parcela', 1: 'Despesas divididas entre as parcelas', 2: 'Só o frete na primeira parcela', 3: 'Só outras despesas na primeira parcela', 4: 'Só o seguro na primeira parcela', 5: 'Só os tributos (IPI e ICMS ST) na primeira parcela' },
		ajuda: `Como o frete, as outras despesas, o seguro e os tributos da venda desta empresa entram nas parcelas a receber dos orçamentos, pedidos e faturamentos do SAX desktop. Não muda a comissão: a base da comissão é sempre a soma dos itens (produtos e serviços), também na comissão por parcela, em que cada parcela recebe a parte dela dessa soma, tanto no SAX desktop quanto no Gerador de comissões do SAX Web.`,
	},
	REC_PADRAO: { ...FINANCEIRO_EMPRESA.REC_PADRAO, ajuda: `${FINANCEIRO_EMPRESA.REC_PADRAO.ajuda} No Gerenciador de comissões (SAX desktop e SAX Web), é o tipo de pagamento que já vem nas parcelas ao gerar o pagamento das comissões.` },
};

/**
 * Combinações de parâmetros de comissão que o SAX desktop não grava (422 em Parâmetros do sistema): `valores` = os
 * valores finais (os gravados com os novos por cima). Devolve a lista de problemas.
 */
function problemasDeComissao(valores) {
	const problemas = [];
	const tipo = String(valores.TIPO_PGTO_COMIS || '').toUpperCase();
	if (tipo === 'F' && String(valores.LIBER_COMIS || '').toUpperCase() === 'M') {
		problemas.push('Liberação da comissão: com a comissão gerada por faturamento, a liberação manual é gravada como "Manual (pelo Gerenciador de comissões)" da lista (código ACC, como no SAX desktop); escolha de novo a liberação');
	}
	if (tipo === 'F' && ['DATA_PAGAMENTO', 'DATA_VENCIMENTO'].includes(String(valores.PERIODO_COMISSAO_FAIXA_VALORES || '').toUpperCase())) {
		problemas.push('Mês que soma a faixa de valores: com a comissão gerada por faturamento, use a data de lançamento ou a de liberação');
	}
	return problemas;
}

// Conciliação bancária (Financeiro > Conciliação bancária; MOVCONTAS.pas e a conciliação do extrato do desktop)
const CONCILIACAO_SISTEMA = {
	LIBER_COMIS: { ...RECEBER_SISTEMA.LIBER_COMIS, ajuda: `${RECEBER_SISTEMA.LIBER_COMIS.ajuda} Na conciliação bancária (SAX desktop e SAX Web), "ao compensar" e "pela conciliação do cartão" liberam a comissão quando o depósito dos cheques é conciliado e bloqueiam de novo quando é desconciliado.` },
	TIPO_PGTO_COMIS: { ...RECEBER_SISTEMA.TIPO_PGTO_COMIS, ajuda: `${RECEBER_SISTEMA.TIPO_PGTO_COMIS.ajuda} Na conciliação do depósito de cheques, "por faturamento" só libera quando todas as parcelas da nota estão pagas e todos os cheques conciliados.` },
	LIBERAR_COMIS_REPASSE: { ...SN, rotulo: 'Cheque repassado conta como compensado para a comissão', ajuda: 'Com a liberação da comissão "ao compensar", trata o cheque repassado a terceiros como compensado ao conciliar o depósito dos outros cheques do mesmo recebimento. Vale no SAX desktop e na conciliação bancária do SAX Web.' },
};
const CONCILIACAO_EMPRESA = {
	PAG_ACEITE: { ...PAGAR_EMPRESA.PAG_ACEITE, ajuda: 'O título a pagar só pode ser baixado depois de marcado como aceito. Vale na baixa do SAX desktop e na do SAX Web (baixa de pagamentos e conciliação bancária pelo extrato).' },
};

// Imobiliária (IMOBILIARIA/forms_cadastro/u_cadastroTipoAdmin.pas e demais telas do desktop que pedem a empresa)
const IMOBILIARIA_SISTEMA = {
	EXIGIR_EMPRESA: { ...SN, rotulo: 'Exigir a empresa nos cadastros', ajuda: 'No SAX desktop, os cadastros que têm o campo Empresa (como Imobiliária > Tipos de administração, contratos e vários cadastros de outros módulos) só são gravados com a empresa informada, e o cadastro novo já vem com a empresa do login. No SAX Web, os tipos de administração, os imóveis e os contratos de locação sempre exigem a empresa, com este parâmetro em "Sim" ou em "Não", e o cadastro novo já vem com a empresa do login. Em "Sim", a Consulta recibos do proprietário (Imobiliária > Recibos) também abre filtrada pela empresa do login, o Relatório recibo do proprietário (Imobiliária > Recibos) abre com a empresa do login já escolhida, como o recibo do proprietário do desktop, e a apuração nova do Repasse personalizado (Imobiliária > Relatórios gerenciais) já vem com a empresa do login, como no desktop; em "Não", a consulta e a apuração abrem com todas as empresas liberadas (a empresa pode ser trocada antes de consultar ou apurar) e o relatório abre sem empresa (ela vem da ordem de repasse escolhida). Em Imobiliária > Parâmetros gerais, com "Sim" a tela abre nos parâmetros da empresa do login, como no desktop; com "Não", o usuário escolhe a empresa. Em Contábil > Lote de lançamentos (SAX desktop e SAX Web), com "Sim" o lote novo já vem com a empresa do login (a competência sugerida é a primeira aberta depois da última encerrada dessa empresa); com "Não", o lote novo vem sem empresa quando o usuário tem mais de uma liberada. Em Contábil > Relatório razão (SAX desktop e SAX Web), com "Sim" a empresa é obrigatória e a tela já abre com a do login; com "Não", o razão pode sair com todas as empresas liberadas ao usuário (cada conta separada por empresa). Em Contábil > Relatório diário, com "Sim" a tela já abre com a empresa do login e ela é obrigatória (no SAX desktop o diário sempre precisa da empresa); com "Não", no SAX Web o diário pode sair com todas as empresas liberadas, cada empresa no seu livro.' },
	HOSTNAME_EXTERNO_SHOPPING: { tipo: 'texto', max: 100, rotulo: 'Shopping: servidor da base externa', ajuda: 'Só para clientes com o módulo Shopping. Endereço do servidor de banco de dados da base externa do shopping. Ao gravar um imóvel com código externo (SAX desktop e SAX Web), a área interna, a área frontal e os coeficientes de condomínio e de publicidade são copiados para o imóvel com esse código na base externa. Em branco, a cópia não é feita.' },
	DATABASE_EXTERNO_SHOPPING: { tipo: 'texto', max: 100, rotulo: 'Shopping: nome da base externa', ajuda: 'Prefixo dos bancos da base externa do shopping (sem "_shopping"): o imóvel é atualizado em <prefixo>_shopping e o registro da alteração vai para o log de <prefixo>_vendas.' },
	PORTA_EXTERNO_SHOPPING: { tipo: 'texto', max: 10, rotulo: 'Shopping: porta da base externa', ajuda: 'Porta do servidor de banco de dados da base externa do shopping (em branco, 3306).' },
};

// Cotações de compra (Compras > Cotações; VENDAS/CadCotacao.pas e Cotacao.pas do desktop). Os marcados com
// tabela: 'empresa_parametros' são só do SAX Web e ficam em principal.empresa_parametros (padrao = valor sem linha gravada)
const COTACOES_SISTEMA = {
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda} Nas cotações do SAX desktop, o preço cotado de produto indexado é multiplicado pelo índice ao gerar o orçamento. No SAX Web o preço da cotação é sempre em reais (o valor que o fornecedor vai cobrar) e não é multiplicado pelo índice.` },
	COD_PROD_OUTROS: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Nº do fabricante', 2: 'Nº original', 3: 'Outro código', 4: 'Referência' }, rotulo: 'Código digitado no campo de produto', ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto na cotação (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web a busca de produtos procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
};
const COTACOES_EMPRESA = {
	DECIMAL_PROD_QTDE_COMPRAS: { ...PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS, ajuda: `${PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS.ajuda} Nas cotações (SAX desktop e SAX Web), é o número de casas das quantidades mostradas e digitadas.` },
	DECIMAL_PROD_UNIT_COMPRAS: { ...PRECOS_EMPRESA.DECIMAL_PROD_UNIT_COMPRAS, ajuda: `${PRECOS_EMPRESA.DECIMAL_PROD_UNIT_COMPRAS.ajuda} Nas cotações (SAX desktop e SAX Web), é o número de casas dos preços digitados e do mapa comparativo.` },
	REC_PADRAO: { ...FINANCEIRO_EMPRESA.REC_PADRAO, ajuda: `${FINANCEIRO_EMPRESA.REC_PADRAO.ajuda} Ao gerar orçamentos pela cotação (SAX desktop e SAX Web), as parcelas usam este tipo de pagamento; no SAX Web dá para escolher outro na hora de gerar, e sem ele configurado a escolha é obrigatória.` },
	cotacao_prazo_resposta_dias: { tipo: 'numero', min: 1, max: 60, padrao: 3, tabela: 'empresa_parametros', rotulo: 'Prazo padrão para os fornecedores responderem (dias)', ajuda: 'Na cotação nova do SAX Web, o prazo para resposta já vem com hoje mais este número de dias, às 17h. O comprador pode mudar em cada cotação. (Só no SAX Web.)' },
	cotacao_validade_link_dias: { tipo: 'numero', min: 1, max: 60, padrao: 30, tabela: 'empresa_parametros', rotulo: 'Validade máxima do link do fornecedor (dias)', ajuda: 'O link enviado ao fornecedor para responder a cotação vale até o prazo para resposta, sem passar deste número de dias depois de gerado (no máximo 60). Depois disso o comprador gera um link novo. (Só no SAX Web.)' },
	cotacao_mensagem_padrao: { tipo: 'texto', max: 1000, padrao: '', tabela: 'empresa_parametros', rotulo: 'Mensagem padrão ao fornecedor', ajuda: 'Texto da mensagem de WhatsApp e e-mail que leva o link da cotação ao fornecedor. Marcadores: {fornecedor}, {empresa}, {cotacao}, {prazo} e {link}. Em branco, vale a mensagem do sistema. (Só no SAX Web.)' },
};

// Solicitações de compra (Compras > Solicitações de compra; VENDAS/SolicCompra.pas e CadSolicCompra.pas do desktop)
const SOLICITACOES_SISTEMA = {
	FORMULA_ESTOQUE_REAL: { tipo: 'texto', max: 200, rotulo: 'Fórmula do estoque real', ajuda: 'O que compõe o estoque real: partes somadas (+) ou subtraídas (-), como "+funEstoqueGeral+funProdCompra-funProdVenda". Partes: funEstoqueGeral (estoque atual dos setores), funProdCompra (pedidos de compra a receber), funAcabEmMont (montagem a produzir), funProdVenda (pedidos de venda a entregar), funProdOrdemServico (ordens de serviço aprovadas), funProdOrcamentoVenda (orçamentos em aberto), funMvtoTransferenciaEnt e funMvtoTransferenciaSai (transferências a receber e a enviar), funAjusteEmpenhoProducao (empenho da produção), funSubEmMont e funSubEmPed (componentes de lotes e pedidos de montagem). Vale na aba Estoque da consulta de solicitações do desktop e, no SAX Web, na prévia das Solicitações de compra (estoque por setor) e em Compras > Movimentação de estoque. No SAX Web o estoque atual sempre entra na conta. Altere com cuidado: muda o estoque real em todo o sistema.' },
	DESTACAR_PRODUTO_ESTOQUE: { ...SN, rotulo: 'Destacar produtos com solicitação de compra aguardando', ajuda: 'Na consulta de produtos do SAX desktop, pinta de cinza os produtos que têm solicitação de compra aguardando e de vermelho os sem estoque. (Só no SAX desktop: no SAX Web a prévia da solicitação mostra as outras solicitações aguardando do mesmo produto.)' },
};
const SOLICITACOES_EMPRESA = {
	SOLIC_COMPRA_AUTOMATICA: { ...SN, rotulo: 'Gerar solicitação de compra automática', ajuda: 'Com "Sim", ao faturar uma saída nesta empresa pelo SAX desktop, o produto com estoque mínimo que ficar abaixo dele ganha uma solicitação de compra automática (origem "Automática") com a quantidade que falta para o mínimo. A geração acontece só no faturamento do desktop; o SAX Web mostra essas solicitações e a origem, mas não gera.' },
};

// DRE Gerencial (FINANCEIRO/DRE.pas e forms_relatorio/u_relAnaliseFinanceira.pas do desktop: Análise financeira)
const DRE_SISTEMA = {
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} Na Análise financeira do desktop e no filtro "Empresa" do DRE Gerencial do SAX Web, as empresas aparecem com este nome.` },
};
const DRE_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda} A Análise financeira do desktop lê este parâmetro da empresa escolhida, mas não mostra quantidades; o DRE Gerencial do SAX Web mostra só valores em reais (2 casas) e não o usa.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} A Análise financeira do desktop lê este parâmetro, mas o CMV sai sempre com 2 casas; o DRE Gerencial do SAX Web também mostra 2 casas.` },
	dre_regime_padrao: { tipo: 'lista', opcoes: { competencia: 'Competência', pagamento: 'Pagamento (caixa)', vencimento: 'Vencimento' }, padrao: 'competencia', tabela: 'empresa_parametros', rotulo: 'Regime padrão do DRE Gerencial', ajuda: 'Regime que o DRE Gerencial já traz marcado ao abrir: pela competência dos títulos (valor do título), pelo pagamento (regime de caixa: valor pago, com juros e descontos, na data do pagamento) ou pelo vencimento. O usuário pode trocar na hora de gerar. Vale a empresa do login. (Só no SAX Web.)' },
};

// Lotes e séries (rotina única de estoque, services/estoque/lotes.js; tela Compras > Estoque > Lotes e séries).
// O tipo do controle (CONTR_LOTE_SERIE do sistema) fica no assunto Produtos.
const LOTES_SISTEMA = {
	EXIGIR_PRAZO_VALIDADE_LOTE_MONT: { ...SN, rotulo: 'Exigir prazo de validade do lote', ajuda: 'Com "Sim" e o controle por lote (Produtos > Controle de lote/série), o lote novo só é aceito com a data de validade: na distribuição em lotes da nota de entrada do SAX Web e do SAX desktop, no acerto de estoque e no lote de montagem do desktop. Lote que já existe é reaproveitado com a validade cadastrada. No cadastro de produtos (desktop e SAX Web), o produto que controla lote passa a exigir o "Prazo de validade do lote (dias)", usado pelo lote de montagem para calcular a validade. Com "Não", a validade e o prazo são opcionais.' },
	INFORMAR_RASTREABILIDADE_VENDAS: { ...SN, rotulo: 'Informar rastreabilidade nas vendas (NF-e)', ajuda: 'Com "Sim", a nota de saída leva o grupo "rastro" (número do lote, quantidade, fabricação e validade) de cada item no XML da NF-e. No SAX desktop esses dados são digitados à parte em cada item (Alterar a rastreabilidade). Nas notas de saída gravadas pelo SAX Web, o rastro é preenchido sozinho a partir do lote escolhido no item, quando ele sai de um único lote com fabricação e validade cadastradas; com mais de um lote, ou sem as datas, a nota é gravada com um aviso e o rastro deve ser informado pelo SAX desktop antes de transmitir.' },
	LISTAR_LOTE_SERIE_PEDIDO: { tipo: 'lista', opcoes: { TODOS: 'Listar todos os lotes com saldo', ENTER: 'Buscar pelo número digitado' }, rotulo: 'Escolha do lote no pedido e na nota', ajuda: 'No SAX desktop, define se a escolha dos lotes lista de uma vez todos os lotes com saldo no setor ou só busca o lote digitado (útil com muitos lotes ou leitor de código de barras). No SAX Web a escolha lista sempre todos os lotes com saldo, da validade mais próxima para a mais distante.' },
};
const LOTES_EMPRESA = {
	CONTR_LOTE_SERIE: { tipo: 'sn', rotulo: 'Controla lote/série (registro da empresa)', ajuda: 'Marcação gravada pelo cadastro de empresas do SAX desktop. Ela não muda nenhum fluxo: o lote é exigido pelo produto ("Controla lote/série" no cadastro de produtos) e o tipo do controle vem de Parâmetros do sistema > Produtos > Controle de lote/série, no SAX desktop e no SAX Web.' },
};

// Acertos de estoque (VENDAS/CADACERTOS.pas, ACERTOS.pas e RELACERTOS.pas do desktop; tela Compras > Estoque > Acertos
// de estoque). Parâmetros que o acerto lê, cada um no nível em que o desktop grava.
const NO_ACERTO = ' No acerto de estoque';
const ACERTOS_SISTEMA = {
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda}${NO_ACERTO} (SAX Web e desktop), o produto que controla pede os lotes/séries da quantidade: na entrada digita ou escolhe o lote; na saída escolhe entre os lotes com saldo no setor. No SAX Web os lotes são pedidos também nos produtos carregados pela grade (o desktop não atualizava os lotes no acerto por grade).` },
	EXIGIR_PRAZO_VALIDADE_LOTE_MONT: { ...LOTES_SISTEMA.EXIGIR_PRAZO_VALIDADE_LOTE_MONT, ajuda: `${LOTES_SISTEMA.EXIGIR_PRAZO_VALIDADE_LOTE_MONT.ajuda}${NO_ACERTO} do SAX Web, o lote novo de uma entrada também só é aceito com a validade.` },
	LISTAR_LOTE_SERIE_PEDIDO: { ...LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO, ajuda: `${LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO.ajuda}${NO_ACERTO} do desktop, com "Listar todos" a saída só escolhe entre os lotes existentes (sem o botão de acrescentar). (A diferença vale só no SAX desktop.)` },
	COD_PROD_OUTROS: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Nº do fabricante', 2: 'Nº original', 3: 'Outro código', 4: 'Referência' }, rotulo: 'Código digitado no campo de produto', ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto no acerto de estoque (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto do acerto é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NO_ACERTO} (SAX Web e desktop), o custo médio e o último custo gravados no movimento de um produto indexado são multiplicados pelo índice (o acerto não altera o custo do produto). No SAX Web, com o índice 0 o custo é gravado sem correção (o desktop gravava zero).` },
	ATIVAR_RECURSOS_WMS: { ...PRODUTOS_SISTEMA.ATIVAR_RECURSOS_WMS, ajuda: 'No SAX desktop, mostra na consulta de acertos o menu "Consultar endereçamento no armazém" (com a permissão 586.01) e destaca os acertos de produtos endereçados. (Só no SAX desktop: o SAX Web não tem o armazém.)' },
};
const ACERTOS_EMPRESA = {
	ESTOQUE_ZERADO: { ...ESTOQUE_EMPRESA.ESTOQUE_ZERADO, ajuda: `${ESTOQUE_EMPRESA.ESTOQUE_ZERADO.ajuda} No acerto de estoque do SAX Web, com "Não" a saída que deixaria o saldo negativo no setor é recusada (com o produto, o setor e o saldo) e nada do acerto é gravado. O acerto do SAX desktop não confere este parâmetro: lá a saída é gravada mesmo deixando o saldo negativo.` },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_ACERTO} (SAX Web e desktop), a quantidade digitada aceita no máximo estas casas (vale a empresa do setor no SAX Web e a do login no desktop); unidade não fracionável aceita só número inteiro.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} No relatório de acertos de estoque do desktop, os custos usam estas casas; no SAX Web o relatório mostra os valores em reais com 2 casas.` },
};

// Acertos MPT de clientes e fornecedores (VENDAS/AcertosSaldos.pas, CadAcertoSaldo.pas e RelAcertosSaldos.pas do desktop;
// tela Compras e Estoque > Acertos MPT). Parâmetros que o acerto lê, cada um no nível em que o desktop grava.
const NO_ACERTO_MPT = ' No acerto MPT (mercadoria em poder de terceiros)';
const ACERTOS_MPT_SISTEMA = {
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NO_ACERTO_MPT}, do SAX desktop e do SAX Web, o custo médio gravado no movimento de um produto indexado é o custo médio do produto multiplicado pelo índice (o acerto não altera o custo do produto). Com "Acertar também o estoque", o acerto de estoque gravado junto usa o mesmo custo. No SAX Web, com o índice 0 o custo é gravado sem correção (o desktop gravava zero).` },
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto no acerto MPT (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto do acerto é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda} No relatório de acertos MPT do SAX desktop, define se a coluna dos lotes/séries se chama Lote, Série ou Série/Lote. O acerto MPT não tem lote nem série; com "Acertar também o estoque" no SAX Web, o produto que controla lote/série não entra (o estoque dele é acertado na tela Acertos de estoque).` },
};
const ACERTOS_MPT_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_ACERTO_MPT} (SAX desktop e SAX Web), a quantidade digitada aceita no máximo estas casas (no SAX Web vale a empresa do login); unidade não fracionável aceita só número inteiro.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} No acerto e no relatório de acertos MPT do SAX desktop, os custos usam estas casas; no SAX Web o custo médio e o valor aparecem em reais, com 2 casas.` },
	ESTOQUE_ZERADO: { ...ESTOQUE_EMPRESA.ESTOQUE_ZERADO, ajuda: `${ESTOQUE_EMPRESA.ESTOQUE_ZERADO.ajuda}${NO_ACERTO_MPT} do SAX Web, com "Acertar também o estoque" e "Não", a saída que deixaria o saldo negativo no setor é recusada e nada é gravado (nem o acerto MPT). O saldo MPT do cliente ou fornecedor pode ficar negativo: isso só gera aviso.` },
};

// Balanços (VENDAS/BALANCOS.pas, u_cadastroBalanco.pas e Digit.pas do desktop; tela Compras e Estoque > Estoque > Balanços).
const NO_BALANCO = ' No balanço';
const BALANCOS_SISTEMA = {
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda}${NO_BALANCO} (SAX Web e desktop), o produto que controla é contado por lote/série (a soma dos lotes é a quantidade do produto) e o encerramento acerta cada lote. No SAX Web a importação de planilha não lança produtos com lote: eles são contados pela tela de contagem.` },
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NO_BALANCO} (SAX Web e desktop), o custo guardado em cada produto na abertura e o custo do movimento de estoque do encerramento de um produto indexado são multiplicados pelo índice. No SAX Web, com o índice 0 o custo é gravado sem correção.` },
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto na contagem e na recontagem do balanço (e em outras telas de lançamento). (Só no SAX desktop: na contagem do SAX Web o produto é achado ao mesmo tempo pelo código, código de barras, referência, outro código ou descrição, e a importação de planilha aceita qualquer um desses códigos.)' },
};
const BALANCOS_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_BALANCO} (SAX Web e desktop), a quantidade contada aceita no máximo estas casas (no SAX Web vale a empresa do setor do balanço; no desktop, a do login); unidade não fracionável aceita só número inteiro.` },
};

// Transferências entre setores (VENDAS/CadTransferenciaEntreSetores.pas e TransferenciaEntreSetores.pas do desktop; tela
// Compras e Estoque > Transferências entre setores). Parâmetros que a transferência lê, cada um no nível em que o desktop grava.
const NA_TRANSFERENCIA = ' Na transferência entre setores';
const TRANSFERENCIAS_SISTEMA = {
	FORMULA_ESTOQUE_REAL: { ...SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL, ajuda: `${SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL.ajuda}${NA_TRANSFERENCIA} (SAX desktop e SAX Web), o estoque real do setor de origem por esta fórmula é o limite da quantidade: acima dele, gravar e efetuar exigem a permissão 053.07 (Efetuar com estoque insuficiente na origem) e pedem confirmação. No SAX Web a própria transferência em aberto não é descontada duas vezes (o desktop contava a transferência que está sendo efetuada como "a enviar").` },
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NA_TRANSFERENCIA} (SAX desktop e SAX Web), o custo gravado no item e no movimento de estoque de um produto indexado é o custo médio multiplicado pelo índice (a transferência não altera o custo do produto). No SAX Web, com o índice 0 o custo é gravado sem correção (o desktop gravava zero).` },
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda}${NA_TRANSFERENCIA} (SAX desktop e SAX Web), o produto que controla pede os lotes/séries da quantidade, escolhidos entre os que têm saldo no setor de origem; ao efetuar, os mesmos lotes saem da origem e entram no destino.` },
	LISTAR_LOTE_SERIE_PEDIDO: { ...LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO, ajuda: `${LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO.ajuda}${NA_TRANSFERENCIA} do desktop, com "Listar todos" a escolha só mostra os lotes existentes (sem o botão de acrescentar). (A diferença vale só no SAX desktop.)` },
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto na transferência entre setores (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
};
const TRANSFERENCIAS_EMPRESA = {
	ESTOQUE_ZERADO: { ...ESTOQUE_EMPRESA.ESTOQUE_ZERADO, ajuda: `${ESTOQUE_EMPRESA.ESTOQUE_ZERADO.ajuda}${NA_TRANSFERENCIA} do SAX Web, com "Não" a saída que deixaria o saldo negativo na origem é recusada ao efetuar, salvo para quem tem a permissão 053.07; no estorno, vale para a saída do destino. A transferência do desktop confere só o estoque real da origem e a permissão 053.07.` },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NA_TRANSFERENCIA} (SAX desktop e SAX Web), a quantidade digitada aceita no máximo estas casas (no SAX Web vale a empresa do setor de origem; no desktop, a do login) e o relatório mostra as quantidades com elas; unidade não fracionável aceita só número inteiro.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} No relatório da transferência do desktop, o custo e o preço unitários usam estas casas; no SAX Web o relatório mostra os valores em reais com 2 casas.` },
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NA_TRANSFERENCIA} do desktop, ao trazer os produtos de um pedido, as quantidades aparecem com as casas da empresa do pedido. (No SAX Web as quantidades trazidas do pedido seguem as casas da empresa do setor de origem.)` },
};

// Requisições (VENDAS/Requisicoes.pas, CadRequisicoes.pas e SetorBaixa.pas do desktop; tela Compras e Estoque >
// Requisições e o aplicativo). Parâmetros que a requisição lê, cada um no nível em que o desktop grava.
const NA_REQUISICAO = ' Na requisição';
const REQUISICOES_SISTEMA = {
	FORMULA_ESTOQUE_REAL: { ...SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL, ajuda: `${SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL.ajuda}${NA_REQUISICAO} (SAX desktop e SAX Web), o estoque real do setor da baixa por esta fórmula é o limite da quantidade ao efetuar: acima dele, só quem tem a permissão 053.07 (Efetuar com estoque insuficiente na origem) efetua, e o SAX Web pede confirmação. No desktop, ao incluir o produto, a tela mostra o estoque real somando todos os setores.` },
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NA_REQUISICAO} (SAX desktop e SAX Web), o custo gravado no item e no movimento de estoque de um produto indexado é o custo médio multiplicado pelo índice (a requisição não altera o custo do produto). No SAX Web, com o índice 0 o custo é gravado sem correção (o desktop gravava zero).` },
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda}${NA_REQUISICAO} do SAX Web, o produto que controla pede os lotes/séries ao efetuar, escolhidos entre os que têm saldo no setor da baixa (no desktop eram escolhidos ao digitar, no setor requisitante).` },
	LISTAR_LOTE_SERIE_PEDIDO: { ...LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO, ajuda: `${LOTES_SISTEMA.LISTAR_LOTE_SERIE_PEDIDO.ajuda}${NA_REQUISICAO} do desktop, com "Listar todos" a escolha só mostra os lotes existentes (sem o botão de acrescentar). (A diferença vale só no SAX desktop.)` },
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto na requisição (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web e no aplicativo o produto é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
};
const REQUISICOES_EMPRESA = {
	ESTOQUE_ZERADO: { ...ESTOQUE_EMPRESA.ESTOQUE_ZERADO, ajuda: `${ESTOQUE_EMPRESA.ESTOQUE_ZERADO.ajuda}${NA_REQUISICAO} do SAX Web, com "Não" a saída que deixaria o saldo negativo no setor da baixa é recusada ao efetuar, salvo para quem tem a permissão 053.07. A requisição do desktop confere só o estoque real do setor da baixa e a permissão 053.07.` },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NA_REQUISICAO} (SAX desktop e SAX Web), a quantidade digitada aceita no máximo estas casas (no SAX Web vale a empresa do setor requisitante ao gravar e a do setor da baixa ao efetuar; no desktop, a do login) e o relatório mostra as quantidades com elas; unidade não fracionável aceita só número inteiro.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} No relatório da requisição do desktop, o custo e o preço unitários usam estas casas; no SAX Web o relatório mostra os valores em reais com 2 casas.` },
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NA_REQUISICAO} do desktop, ao trazer os produtos de um pedido, as quantidades aparecem com as casas da empresa do pedido. (No SAX Web as quantidades trazidas do pedido seguem as casas da empresa do setor requisitante.)` },
};

// Corretor de estoque (VENDAS/form_cadastro/u_cadastroCorretorEstoque.pas e data_module/u_dm_corretorestoque.pas do
// desktop; tela Compras e Estoque > Corretor de estoque). Parâmetros que o corretor lê, cada um no nível em que o desktop grava.
const NO_CORRETOR = ' No corretor de estoque';
const CORRETOR_SISTEMA = {
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto no filtro de produtos do corretor de estoque (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NO_CORRETOR} do SAX Web, o custo médio e o último custo gravados no movimento de correção de um produto indexado são multiplicados pelo índice, como no acerto de estoque (a correção não altera o custo do produto; com o índice 0 o custo é gravado sem correção). O corretor do SAX desktop grava o custo do cadastro, sem o índice.` },
};
const CORRETOR_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_CORRETOR} (SAX desktop e SAX Web), a quantidade do movimento de correção, já na unidade base do produto, é gravada com estas casas (no SAX Web vale a empresa do setor corrigido; no desktop, a do login). As diferenças e o saldo ajustado do setor não são arredondados.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda}${NO_CORRETOR} o SAX desktop lê este parâmetro, mas não o usa: os custos do movimento de correção são gravados sem arredondar, no desktop e no SAX Web.` },
};

// Lotes de montagem (VENDAS/forms_consulta/u_consultaLoteMontagem.pas e VENDAS/CadLote.pas do desktop; tela Compras e
// Estoque > Lotes de montagem). Parâmetros que o lote de montagem lê, cada um no nível em que o desktop grava.
const NO_LOTE_MONTAGEM = ' No lote de montagem';
const LOTE_MONTAGEM_SISTEMA = {
	CONTR_LOTE_SERIE: { ...PRODUTOS_SISTEMA.CONTR_LOTE_SERIE, ajuda: `${PRODUTOS_SISTEMA.CONTR_LOTE_SERIE.ajuda}${NO_LOTE_MONTAGEM} (SAX desktop e SAX Web), ao finalizar, o produto montado que controla pede os lotes/séries em que entra no setor e o componente que controla sai pelos lotes separados no lote ou pelos escolhidos na hora, entre os que têm saldo no setor.` },
	// Necessidades de montagem (VENDAS/NecProducao.pas; tela Compras e Estoque > Montagem > Necessidades de montagem)
	FORMULA_ESTOQUE_REAL: { ...SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL, ajuda: `${SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL.ajuda} Nas Necessidades de montagem (SAX desktop e SAX Web, com "Considerar estoque e montagens"), o estoque real do produto acabado é calculado por esta fórmula; no SAX Web, no setor de cada pedido, com os pedidos de venda devolvidos e a montagem (funAcabEmMont) tirada, porque cada item de pedido e cada lote entram na conta um a um: o estoque é consumido uma vez por produto, da previsão de entrega mais antiga para a mais nova. O desktop somava todos os setores e repetia a mesma necessidade em todos os itens do produto.` },
};
const LOTE_MONTAGEM_EMPRESA = {
	SEPAR_AUTO_PROD: { ...SN, rotulo: 'Separar automaticamente a composição do lote de montagem', ajuda: `Com "Sim", ao incluir um produto num lote de montagem, os componentes da composição que não controlam lote/série já ficam separados (a quantidade separada é a quantidade do componente); os que controlam lote/série continuam pedindo a separação dos lotes. Com "Não", no SAX desktop a baixa da montagem exige a separação manual da composição. Vale a empresa do setor de origem do lote no SAX Web e a do login no desktop. Vale também para o lote gerado ou completado pelas Necessidades de montagem, inclusive com a composição personalizada do item do pedido de venda. (No SAX Web a finalização baixa toda a composição mesmo sem separação; o parâmetro só grava o separado, para o desktop.) No SAX desktop fica em Empresa > Parâmetros, bloco Montagem.` },
	MONT_FATUR: { ...SN, rotulo: 'Montagem no faturamento', ajuda: 'Com "Sim", o faturamento (nota fiscal) do SAX desktop monta na hora os produtos do pedido marcados como montagem: cria um lote de montagem já finalizado, sem setor de origem, que dá entrada no produto e baixa os componentes. Esses lotes aparecem em Compras e Estoque > Lotes de montagem como "lote automático do faturamento" (sem setor), visíveis a todos os usuários, e não podem ser alterados. Com "Não", o pedido de montagem não é montado no faturamento. O cálculo do estoque real (pedidos de montagem a produzir) também considera este parâmetro. No SAX Web o lote automático não é criado (fica para uma etapa futura).' },
	ESTOQUE_ZERADO: { ...ESTOQUE_EMPRESA.ESTOQUE_ZERADO, ajuda: `${ESTOQUE_EMPRESA.ESTOQUE_ZERADO.ajuda}${NO_LOTE_MONTAGEM} do SAX Web, com "Não" a finalização que deixaria um componente com saldo negativo no setor do lote é recusada e nada é gravado.` },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_LOTE_MONTAGEM} (SAX desktop e SAX Web), a quantidade a montar aceita no máximo estas casas (no SAX Web vale a empresa do setor de origem; no desktop, a do login); unidade não fracionável aceita só número inteiro. Nas Necessidades de montagem, as quantidades da tela usam estas casas e a sugestão "Montar" é a necessidade arredondada para cima nelas (inteira quando a unidade não é fracionável).` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda} Na ficha do lote de montagem do desktop, os custos unitários usam estas casas; no SAX Web a ficha mostra os custos em reais com 2 casas (só para quem tem a permissão 063.09).` },
};

// Necessidade de compra (VENDAS/NecCompra.pas e uTransferenciaNecessidadeCompra.pas do desktop; tela Compras > Necessidade
// de compra do SAX Web). Parâmetros que a necessidade lê, cada um no nível em que o desktop grava. Meses de consumo, dias
// para cobrir e segurança % não são parâmetros: ficam na própria tela (decisão 7 de 12/11/2026).
const NA_NECESSIDADE = ' Na Necessidade de compra do SAX Web';
const NECESSIDADE_SISTEMA = {
	FORMULA_ESTOQUE_REAL: { ...SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL, ajuda: `${SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL.ajuda}${NA_NECESSIDADE}, o disponível projetado de cada produto é o estoque real por esta fórmula, somando os setores escolhidos na tela, e cada parte aparece separada na prévia. A necessidade de compra do desktop não usa esta fórmula: ela tem uma conta própria, ligada pelas caixas da tela.` },
	FORNECEDOR_COLABORADOR: { ...FORNECEDORES_SISTEMA.FORNECEDOR_COLABORADOR, ajuda: `${FORNECEDORES_SISTEMA.FORNECEDOR_COLABORADOR.ajuda} Na necessidade de compra (SAX desktop e SAX Web), a lista vale na escolha do fornecedor do filtro e dos fornecedores sugeridos para a cotação e os orçamentos.` },
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} Na Transferência Necessidade de Compra do desktop, as empresas aparecem com este nome. (O SAX Web mostra o nome fantasia.)` },
};
const NECESSIDADE_EMPRESA = {
	CONSID_COMPRAS: { ...SN, rotulo: 'Contar os pedidos de compra a receber na necessidade de compra', ajuda: 'No SAX desktop, deixa marcada a caixa "Comprado" ao abrir a Necessidade de compra (os pedidos de compra aprovados e ainda não recebidos diminuem a necessidade). No SAX Web, quando a fórmula do estoque real (Parâmetros do sistema > Estoque real) não tem os pedidos de compra, "Sim" faz o saldo a receber entrar à parte no disponível projetado, aparecendo separado na prévia; com "Não", o a receber só é mostrado. Se a fórmula já tem os pedidos de compra, eles contam uma vez só. Vale a empresa do CNPJ do login (ou a primeira ativa).' },
	DECIMAL_PROD_QTDE_COMPRAS: { ...PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS, ajuda: `${PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS.ajuda} Na Necessidade de compra (SAX desktop e SAX Web), é o número de casas da quantidade sugerida: no SAX Web, a sugestão de uma unidade fracionável de fator 1 é arredondada para cima nestas casas (unidade com fator maior que 1 ou não fracionável sai sempre inteira).` },
	DECIMAL_PROD_UNIT_COMPRAS: { ...PRECOS_EMPRESA.DECIMAL_PROD_UNIT_COMPRAS, ajuda: `${PRECOS_EMPRESA.DECIMAL_PROD_UNIT_COMPRAS.ajuda} Na Necessidade de compra do desktop, formata o último custo e o custo médio da grade. (O SAX Web mostra os valores em reais.)` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda} Na Necessidade de compra do desktop, a marca aparece como "Editora" (só no SAX desktop: a Necessidade de compra do SAX Web mostra "Marca").` },
};

// Setores de estoque (_Shared/SETORES.pas e CADSETORES.pas do desktop; Compras > Cadastros > Setores de estoque do SAX Web)
const SETORES_SISTEMA = {
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} Na consulta de setores (SAX desktop e SAX Web: filtro "Empresa", coluna Empresa da grid e escolha da empresa no cadastro do setor), as empresas aparecem com este nome; em branco, o nome reduzido.` },
};

// Fluxo de caixa (FINANCEIRO/FluxoCaixa.pas do desktop)
const FLUXO_CAIXA_SISTEMA = {
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} No filtro "Empresas" do Fluxo de caixa (desktop e SAX Web), as empresas aparecem com este nome.` },
};

// Controle de férias: Parametros.pas (aba Financeiro) e u_avisoVencimentoFerias.pas do desktop e Financeiro > Pagamentos > Férias do SAX Web
const FERIAS_SISTEMA = {
	ATIVAR_ALERTA_FERIAS: { ...SN, rotulo: 'Avisar o vencimento das férias dos colaboradores', ajuda: 'Com "Sim", o SAX desktop mostra no login, para os colaboradores marcados para receber o alerta de vencimento de férias, a lista dos períodos aquisitivos perto de vencer. (O aviso no login é só do SAX desktop; no SAX Web, o controle de férias tem o filtro "A vencer".)' },
	PRAZO_DIAS_AVISO_FERIAS: { tipo: 'numero', min: 0, max: 99, rotulo: 'Prazo (dias) do alerta de vencimento das férias', ajuda: 'Quantos dias antes do vencimento o SAX desktop começa a avisar no login. No SAX Web (Financeiro > Pagamentos > Férias), é o prazo do filtro e do resumo "A vencer": períodos não completos com a data limite nos próximos dias (zero = 30 dias). Também é o contador do próximo período aquisitivo criado pelo cadastro de férias (SAX desktop e SAX Web).' },
	FERIAS_AVISAR_CADAXDIAS: { tipo: 'numero', min: 0, max: 99, rotulo: 'Repetir o alerta de férias a cada (dias)', ajuda: 'De quantos em quantos dias o SAX desktop repete o aviso de vencimento das férias no login. (Só no SAX desktop.)' },
};

// Cenários: FINANCEIRO/forms_cadastro/u_cadastrocenario.pas e forms_consulta/u_consultaprevisao.pas do desktop e Financeiro > Cenários do SAX Web
const CENARIOS_SISTEMA = {
	EXIBIR_CONTASRESULTADOCENARIO: { ...SN, rotulo: 'Mostrar só as contas de resultado na previsão do cenário', ajuda: 'Com "Sim", a previsão mensal do cenário (SAX desktop e SAX Web, Financeiro > Cenários) mostra só as contas do plano financeiro do tipo Resultado; as de Ativo e Passivo continuam no cenário, mas ficam fora da tela. Vale também para o Previsto x realizado e o comparativo de cenários (SAX desktop e SAX Web, Financeiro > Previsto x realizado): com "Sim", o tipo de conta fica fixo em Resultado. Com "Não", aparecem todas as contas, com o filtro por tipo de conta.' },
	EXIGIR_EMPRESA: { ...IMOBILIARIA_SISTEMA.EXIGIR_EMPRESA, ajuda: 'Com "Sim", o cenário novo já vem com a empresa do login (SAX desktop e SAX Web, Financeiro > Cenários). Nos dois, a empresa só pode ficar em branco ("Todas as empresas") quando o cenário tem centro de custo, projeto ou atividade. No comparativo de cenários do desktop e na visão por centro de custo do Previsto x realizado (SAX Web, Financeiro > Previsto x realizado), com "Sim" a tela já abre com a empresa do login; com "Não", com a primeira empresa liberada ao usuário (pode ser trocada).' },
	ATIVAR_TETO_GASTOS: { ...PAGAR_SISTEMA.ATIVAR_TETO_GASTOS },
};

// Projetos (obras): PROJETO/forms_cadastro/u_cadastroprojeto.pas do desktop e Financeiro > Cadastros > Projetos (obras) do SAX Web
const PROJETOS_SISTEMA = {
	OBRIGATORIO_RESPONSAVEL_PROJETO: { ...SN, rotulo: 'Exigir o responsável pelo projeto', ajuda: 'O projeto (obra) só é gravado com um responsável (colaborador) informado. Vale no cadastro de projetos do SAX desktop e no do SAX Web (Financeiro > Cadastros > Projetos).' },
	PROJETO_CIDADES_IGUAIS: { ...SN, rotulo: 'Permitir a mesma cidade em mais de um projeto', ajuda: 'Nas cidades do cadastro de projetos, com "Não" uma cidade só pode estar em um projeto: ao incluir uma cidade que já está em outro projeto, a gravação é recusada dizendo qual projeto a usa. Vale no cadastro de projetos do SAX desktop (aba Cidades) e no do SAX Web (Financeiro > Cadastros > Projetos).' },
	PRODUTOS_PARA_RESUMO_PROJETOS: { ...SN, rotulo: 'Resumo do projeto só com os produtos selecionados', ajuda: 'Com "Sim", o resumo do projeto conta só os orçamentos e pedidos que têm produtos marcados para o resumo (no desktop: Projetos > Parâmetros do Resumo do Projeto). Vale na aba Resumo da consulta de projetos do SAX desktop e no resumo de vendas da prévia do projeto no SAX Web; a marcação dos produtos ainda é feita só no desktop.' },
	// Gestão de projetos, etapa 3: apontamento de horas (controllers/geral/projeto_apontamento.js; só do SAX Web)
	projeto_apontamento_aprovacao: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Aprovar as horas apontadas nos projetos', ajuda: 'Com "Sim", as horas lançadas em Projetos > Horas ficam "lançadas" até alguém com a permissão Aprovar (1046.03) aprovar ou rejeitar (com o motivo, que avisa o colaborador no sino); a hora aprovada não pode mais ser alterada nem excluída pelo colaborador. O painel do projeto mostra as aprovadas e as que aguardam aprovação. Com "Não" (padrão), toda hora lançada já vale no painel e no custo do projeto, e a aprovação fica disponível só para quem quiser conferir. (Só no SAX Web.)' },
	projeto_apontamento_limite_dia: { tipo: 'numero', min: 0, max: 24, padrao: 0, tabela: 'parametros_web', rotulo: 'Máximo de horas apontadas por pessoa no dia', ajuda: 'Soma das horas que um colaborador pode ter lançadas em um mesmo dia, em todos os projetos (lançamento manual, semana e cronômetro). Acima disso a gravação é recusada mostrando quanto já há no dia. Zero (padrão) deixa sem limite. (Só no SAX Web.)' },
	// Gestão de projetos, etapa 4: capacidade da equipe no cronograma (utils/capacidade_equipe.js; só do SAX Web)
	projeto_jornada_padrao: { tipo: 'numero', min: 0, max: 24, padrao: 8, tabela: 'parametros_web', rotulo: 'Jornada padrão da equipe (horas por dia, de segunda a sexta)', ajuda: 'Horas de trabalho por dia, de segunda a sexta, de quem não tem jornada cadastrada em Projetos > Horas > Capacidade da equipe. É a capacidade usada na visão Equipe do cronograma do projeto para mostrar quem está livre, cheio ou sobrecarregado (feriados, férias e ausências descontam). (Só no SAX Web.)' },
};

// Aparência do SAX Web (só da web). tabela: 'parametros_web' = principal.parametros_web (chave/valor, utils/parametros_web.js;
// padrao = valor sem linha gravada ou sem a tabela)
const TAMANHOS_FONTE = { pequeno: 'Pequeno (90%)', normal: 'Normal (100%)', grande: 'Grande (112%)', muito_grande: 'Muito grande (125%)' };
const APARENCIA_SISTEMA = {
	tamanho_fonte_padrao: { tipo: 'lista', opcoes: TAMANHOS_FONTE, padrao: 'normal', tabela: 'parametros_web', rotulo: 'Tamanho das letras padrão', ajuda: 'Tamanho das letras do SAX Web para quem ainda não escolheu o seu. Cada usuário pode escolher outro tamanho no menu do usuário (canto superior direito) > Tamanho das letras, e a escolha dele vale em qualquer computador; quem escolher "Usar o padrão do sistema" volta a seguir este parâmetro. Vale para todas as empresas, a partir da próxima página aberta. (Só no SAX Web.)' },
};

// Etiquetas (configurador e geração do SAX Web: docs/etiquetas/; no desktop CadTipoEtiqueta, EtiqPedidos, EtiqFatur e
// EtiquetaOrc). O desktop não tem parâmetro próprio de etiqueta: lê as casas decimais da empresa e o WMS (tipo Armazém).
const NA_ETIQUETA = ' Nas etiquetas (SAX desktop e SAX Web)';
const ETIQUETAS_SISTEMA = {
	ATIVAR_RECURSOS_WMS: { ...PRODUTOS_SISTEMA.ATIVAR_RECURSOS_WMS, ajuda: `${PRODUTOS_SISTEMA.ATIVAR_RECURSOS_WMS.ajuda} Nas Configurações de etiquetas do desktop, também libera o tipo de etiqueta Armazém. (As etiquetas de armazém ainda não existem no SAX Web.)` },
};
const ETIQUETAS_EMPRESA = {
	etiqueta_imprimir_faturar: { ...SN, padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Imprimir etiquetas ao faturar', ajuda: 'Com "Sim", ao faturar uma nota desta empresa o SAX Web gera as etiquetas da nota com o modelo abaixo (por volume, como o modelo define). Enquanto a impressão direta na impressora térmica não existe, o SAX Web abre o PDF das etiquetas para conferir e imprimir. (Só no SAX Web.)' },
	// tipo 'etiqueta_modelo': lista dos modelos de faturamento ativos (controllers/parametro/parametros_sistema.js); 0 = o padrão
	etiqueta_modelo_faturar: { tipo: 'etiqueta_modelo', min: 0, max: 99999999, padrao: null, tabela: 'empresa_parametros', rotulo: 'Modelo de etiqueta ao faturar', ajuda: 'Modelo de etiqueta de faturamento usado ao faturar (cadastrado em Parâmetros > Configurações de etiquetas; a lista mostra os de faturamento ativos de todas as empresas e os desta). "Modelo padrão de faturamento": vale o modelo marcado como padrão de faturamento — de início, o "DANFE simplificado - etiqueta". Se o modelo escolhido for inativado depois, também vale o padrão. (Só no SAX Web.)' },
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NA_ETIQUETA}, as quantidades dos itens aparecem com estas casas (no SAX Web, a quantidade inteira sai sem casas decimais). Em branco, vale a casa decimal da quantidade da empresa.` },
	DECIMAL_PROD_UNIT_VENDAS: { tipo: 'numero', min: 0, max: 7, rotulo: 'Casas decimais do valor unitário nas vendas', ajuda: `Casas decimais dos valores unitários (preços e custos) nas vendas desta empresa.${NA_ETIQUETA}, o preço de venda, o preço unitário e os custos dos itens aparecem com estas casas; em branco, vale a casa decimal do valor unitário da empresa.` },
};

// Compras > Pedidos: conferência do recebimento (separação do pedido de compra; VENDAS/SeparPedido.pas com COMP_VEND = 'C'
// no desktop). Feita pelo aplicativo e pelo SAX Web (services/compra/conferencia_recebimento.js); grava nos mesmos campos
// que a nota de entrada do desktop lê. Decisões de 13/11/2026.
const CONFERENCIA_SISTEMA = {
	SEPAR_SUPERIOR_COMPRA: { ...SN, rotulo: 'Conferir acima da quantidade do pedido de compra', ajuda: 'Com "Sim", a conferência do recebimento (aplicativo, SAX Web e a separação do pedido de compra do SAX desktop) aceita uma quantidade conferida maior que o saldo do item (pedido menos o que já entrou por nota). Com "Não", o conferido fica limitado ao saldo e a leitura que passa dele é recusada e registrada como ocorrência. Vale para todas as empresas.' },
	EXIGIR_PRAZO_VALIDADE_LOTE_MONT: { ...LOTES_SISTEMA.EXIGIR_PRAZO_VALIDADE_LOTE_MONT, ajuda: `${LOTES_SISTEMA.EXIGIR_PRAZO_VALIDADE_LOTE_MONT.ajuda} Na conferência do recebimento, o lote novo informado também só é aceito com a validade.` },
};
const CONFERENCIA_EMPRESA = {
	conferencia_cega_compra: { ...SN, padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Conferência do recebimento às cegas', ajuda: 'Com "Sim", o aplicativo e o SAX Web não mostram a quantidade pedida nem o saldo dos itens durante a conferência do recebimento: o conferente conta o que chegou sem saber quanto era esperado, e só no resumo final aparecem as diferenças (faltou, sobrou). Separado da separação cega dos pedidos de venda.' },
	SETOR_PADRAO_SEPAR_PED: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Setor padrão da separação e da conferência (código)', ajuda: 'Código do setor que já vem na conferência do recebimento (e na separação de pedidos do SAX desktop) quando o pedido não tem setor. Trocar o setor na conferência exige a permissão 028.10 (Alterar setor da separação). Zero deixa sem setor padrão.' },
	UTILIZA_LEITOR: { ...SN, rotulo: 'Usar leitor de código de barras na separação (SAX desktop)', ajuda: 'Só no SAX desktop: com "Sim", a separação de pedidos abre a tela com leitor. No aplicativo e no SAX Web, a conferência do recebimento sempre aceita a leitura do código de barras e também a digitação da quantidade.' },
	SEPAR_AUTO_COMPRA: { ...COMPRAS_EMPRESA.SEPAR_AUTO_COMPRA, ajuda: `${COMPRAS_EMPRESA.SEPAR_AUTO_COMPRA.ajuda} Itens reprovados nunca são separados. Com a separação automática, a conferência do recebimento já abre com esses itens conferidos.` },
};

// Compras: avaliação de fornecedores (IQF; services/compras/avaliacao_fornecedor/, decisões de 13/11/2026). Só do SAX Web
// (principal.parametros_web); as categorias, pesos, faixas, classes e documentos ficam em Compras > Parametrização da
// avaliação de fornecedores. Todo o processo é opcional: sem "Usar a avaliação de fornecedores" nada é calculado nem exigido.
const AVALIACAO_SISTEMA = {
	avaliacao_fornecedor_ativa: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Usar a avaliação de fornecedores', ajuda: 'Liga o processo de avaliação de fornecedores (IQF): o SAX Web passa a registrar cada recebimento dos pedidos de compra (prazo, quantidade, qualidade, preço e divergências), calcula a nota e a classe (A, B, C, D) de cada fornecedor e as mostra em Compras > Avaliação de fornecedores, na cotação e no orçamento de compra. Com "Não", nada é calculado nem exigido e os demais parâmetros deste bloco não valem. (Só no SAX Web.)' },
	avaliacao_fornecedor_inicio: { tipo: 'data', padrao: '', tabela: 'parametros_web', rotulo: 'Início do cálculo', ajuda: 'Data a partir da qual os recebimentos (notas de entrada dos pedidos de compra) entram na avaliação. Recebimentos anteriores não contam, mesmo que estejam dentro da janela. Obrigatória para ligar a avaliação.' },
	avaliacao_fornecedor_janela_meses: { tipo: 'numero', min: 3, max: 36, padrao: 12, tabela: 'parametros_web', rotulo: 'Janela da avaliação (meses)', ajuda: 'Quantos meses de recebimentos entram na nota de cada fornecedor (janela móvel que termina no mês avaliado).' },
	avaliacao_fornecedor_peso_recentes: { tipo: 'numero', min: 1, max: 5, padrao: 2, tabela: 'parametros_web', rotulo: 'Peso dos últimos 3 meses', ajuda: 'Quantas vezes um recebimento dos últimos 3 meses vale mais que os antigos (1 = todos valem igual), para a nota acompanhar o desempenho recente.' },
	avaliacao_fornecedor_minimo: { tipo: 'numero', min: 1, max: 100, padrao: 5, tabela: 'parametros_web', rotulo: 'Mínimo de recebimentos para a nota valer', ajuda: 'Abaixo deste número de recebimentos na janela, o fornecedor fica "em observação": a nota aparece como provisória e ele não recebe classe (exceto a classe D por fraude ou não conformidade gravíssima).' },
	compra_previsao_entrega_obrigatoria: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Previsão de entrega obrigatória no pedido de compra', ajuda: 'Com "Sim" (e a avaliação ligada), o SAX Web só finaliza o orçamento de compra (vira pedido) e só grava os dados do pedido com a previsão de entrega informada e depois do dia do pedido, para a nota de prazo ser justa. Pedidos sem previsão (inclusive os feitos no desktop) não contam no prazo.' },
	compra_tolerancia_atraso_dias: { tipo: 'numero', min: 0, max: 30, padrao: 0, tabela: 'parametros_web', rotulo: 'Tolerância de atraso (dias)', ajuda: 'Entrega até esse número de dias depois da previsão ainda conta como no prazo. A data da entrega é a da conferência do recebimento; sem conferência, a entrada da nota.' },
	avaliacao_nota_atendimento_obrigatoria: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Nota de atendimento obrigatória para quem compra', ajuda: 'Com "Sim" (e a avaliação ligada), ao finalizar o orçamento de compra no SAX Web (virar pedido) o comprador dá uma nota de 1 a 5 ao atendimento do fornecedor (resposta, negociação, suporte); a nota também pode ser dada ou trocada depois, em "Mais ações" do pedido. Notas 1 e 2 pedem um comentário. Com "Não", a nota é opcional; sem notas, o critério Atendimento não entra no cálculo e o peso dele se redistribui.' },
	avaliacao_nota_conformidade_obrigatoria: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Nota de conformidade obrigatória para quem recebe', ajuda: 'Com "Sim" (e a avaliação ligada), ao encerrar a conferência do recebimento (aplicativo e SAX Web) o conferente dá uma nota de 1 a 5 à entrega (embalagem, documentação, identificação); notas 1 e 2 pedem um comentário. Com "Não", a nota é opcional.' },
	avaliacao_bloquear_classe_c: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Exigir aprovação para comprar de fornecedor classe C', ajuda: 'Com "Sim", o orçamento de compra de um fornecedor classe C só vira pedido com a aprovação de quem tem a permissão 1029.06. Com "Não" (padrão), a classe só aparece como aviso.' },
	avaliacao_bloquear_classe_d: { ...SN, padrao: 'N', tabela: 'parametros_web', rotulo: 'Bloquear compra de fornecedor classe D', ajuda: 'Com "Sim", o orçamento de compra de um fornecedor classe D só vira pedido com justificativa e a permissão 1029.05. Com "Não" (padrão), a classe só aparece como aviso.' },
	avaliacao_peso_preco_cotacao: { tipo: 'numero', min: 0, max: 100, padrao: 60, tabela: 'parametros_web', rotulo: 'Peso do preço na nota da cotação (%)', ajuda: 'Na cotação, a nota de cada fornecedor = este peso × nota do preço (o menor preço vale 100) + o restante × IQF do fornecedor. Ex.: 60 = 60% preço e 40% avaliação. A tela mostra como cada nota foi calculada.' },
};

// Separação e conferência de pedidos: aplicativo de celular (separação com o carrinho) e SAX Separação (conferência e
// embalagem no Windows). Ficam em empresa_parametros, empresa_param_status_separacao e empresa_param_status_conferencia
// (só do SAX Web); a aba do aplicativo em Empresas > Parâmetros da empresa grava os mesmos campos.
// Desktop: Parâmetros do sistema > aba Geral, "Separação produto superior na Venda ?" (Parametros.pas, cmbSeparSuperior);
// lido pela separação de pedidos (SeparPedido, uSeparPedidoComLeitorFaturamento, SeparProdLotePed, SelectQuantidade),
// pela separação de estoque do PPCP (u_separacaoestoqueppcp) e pela conferência do SAX Separação
// (services/vendas/conferencia/contexto.js e gravacao.js). O aplicativo de celular não o usa.
const SEPARACAO_SISTEMA = {
	SEPAR_SUPERIOR: { ...SN, rotulo: 'Separar acima da quantidade vendida', ajuda: 'Com "Sim", a separação aceita uma quantidade maior que a do pedido de venda (vendido menos o que já foi faturado): na conferência do SAX Separação (Windows) a leitura a mais é aceita, e no SAX desktop vale na separação de pedidos (com e sem leitor), na separação por lote de pedidos e na separação de estoque do PPCP. Com "Não", a leitura que passa do vendido é recusada com a mensagem de quanto falta e fica registrada em Ocorrências da separação como "Acima do vendido". Na conferência às cegas a leitura a mais é contada e aparece como diferença ao finalizar; se o conferente finalizar assim mesmo, grava até o vendido. Vale para todas as empresas. Para os pedidos de compra, veja "Conferir acima da quantidade do pedido de compra".' },
	// Desktop: Parâmetros do sistema, "Permite digitação na separação de Pedidos" (cbPERMITE_DIGITACAO_SEPARACAO; grava S/N)
	PERMITE_DIGITACAO_SEPARACAO: { ...SN, rotulo: 'Permitir informar a quantidade na separação', ajuda: 'Com "Sim", o conferente pode informar a quantidade de uma leitura em vez de ler o produto várias vezes: no SAX Separação (Windows), com a tecla F2 (quantidade da próxima leitura) ou digitando a quantidade e um asterisco antes do código (ex.: 5*7891234567890); no SAX desktop, com o duplo clique no item da separação com leitor. Com "Não", o SAX Separação recusa a leitura com quantidade e cada leitura conta 1 unidade (ou a quantidade da embalagem lida). Não tem relação com "Conferência: aceitar código digitado" (Parâmetros da empresa), que trata de digitar o código do produto. Vale para todas as empresas.' },
	// Desktop: Parâmetros do sistema, "Separação de Estoque por Código de Barras" (cmbSeparacaoEstoqueCodigoBarras: N = normal,
	// D = como devolução); lido pela separação com leitor do desktop e pela conferência do SAX Separação
	SEPARACAO_ESTOQUE_CODIGO_BARRA: { tipo: 'lista', opcoes: { N: 'Separação normal (soma a cada leitura)', D: 'Separação como devolução (desconta a cada leitura)' }, rotulo: 'Separação por código de barras: somar ou descontar', ajuda: 'Como cada leitura do código de barras altera a quantidade separada. Normal: o item começa em zero e cada leitura soma a quantidade lida, até chegar ao vendido. Como devolução: o item começa com a quantidade vendida e cada leitura desconta a quantidade lida, até chegar a zero (uma leitura que passaria de zero é recusada). Vale na conferência do SAX Separação (Windows) e na separação de pedidos com leitor do SAX desktop. Na conferência às cegas a contagem é sempre normal, do zero para cima. Vale para todas as empresas.' },
};
const SEPARACAO_EMPRESA = {
	habilitar_separacao_caixa: { ...SN, padrao: 'S', tabela: 'empresa_parametros', rotulo: 'Separação com carrinho obrigatória', ajuda: 'Sim: o separador precisa ler o carrinho (caixa) no aplicativo de celular para começar a separação, e a conferência e a embalagem no SAX Separação começam pela leitura desse carrinho, que fica "aguardando conferência" quando a separação é encerrada no celular. Não: separa sem carrinho — o aplicativo não pede nem vincula carrinho e o SAX Separação separa pelo número do pedido, como o SAX desktop. Sem configuração vale Sim. (Só no SAX Web, no aplicativo e no SAX Separação.)' },
	// tipo 'status_lista': uma linha por status na `tabela` (controllers/parametro/parametros_sistema.js); vazio = todos
	status_separacao: { tipo: 'status_lista', max: 100, padrao: '', tabela: 'empresa_param_status_separacao', rotulo: 'Status disponíveis para separação (aplicativo de celular)', ajuda: 'Status dos pedidos que aparecem para separar (buscar os produtos no estoque) na lista do aplicativo de celular. Em branco, todos os pedidos liberados aparecem. Não vale para a conferência e a embalagem no SAX Separação, que seguem os "Status disponíveis para conferência". (Só no SAX Web e no aplicativo.)' },
	status_conferencia: { tipo: 'status_lista', max: 100, padrao: '', tabela: 'empresa_param_status_conferencia', rotulo: 'Status disponíveis para conferência (SAX Separação)', ajuda: 'Status dos pedidos que aparecem para conferir e embalar no SAX Separação (Windows), na lista e na busca pelo número do pedido. Em branco, todos os pedidos liberados aparecem. F4 mostra também os pedidos dos outros status; abrir um deles exige a permissão "Separar pedido fora dos status disponíveis" (580.04) ou a autorização de quem a tem. A conferência pela leitura de um carrinho que já foi separado no celular ("aguardando conferência") não depende destes status. Quando o parâmetro foi criado, recebeu a mesma lista dos status disponíveis para separação. (Só no SAX Web e no SAX Separação.)' },
	conferencia_aceita_digitacao: { ...SN, padrao: 'S', tabela: 'empresa_parametros', rotulo: 'Conferência: aceitar código digitado', ajuda: 'Sim: na conferência do SAX Separação (Windows) o conferente pode ler o código de barras pelo leitor ou digitar o código do produto. Não: só a leitura pelo leitor é aceita; digitar o código passa a exigir a permissão "Digitar o código do produto na conferência" (580.05), do próprio conferente (não há autorização de outro usuário). (Só no SAX Separação.)' },
	conferencia_cega: { ...SN, padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Conferência às cegas', ajuda: 'Sim: o SAX Separação (Windows) não mostra as quantidades já lidas ou separadas durante a conferência — o conferente conta o que está no carrinho do zero. Ao finalizar com diferença, mostra os produtos e quanto está diferente, e o conferente escolhe entre finalizar assim mesmo ou voltar a ler (sem permissão própria). Cada diferença fica registrada para auditoria, com o conferente, a estação e se ele finalizou com ela, e pode ser consultada no próprio SAX Separação. (Só no SAX Separação.)' },
	// tipo 'etiqueta_modelo' com etiqueta.origem/unidade: só os modelos de pedido por volume
	etiqueta_modelo_separacao: { tipo: 'etiqueta_modelo', etiqueta: { origem: 'PEDIDO', unidade: 'VOLUME', padraoTexto: 'Modelo padrão de pedido por volume' }, min: 0, max: 99999999, padrao: null, tabela: 'empresa_parametros', rotulo: 'Modelo de etiqueta da separação', ajuda: 'Modelo das etiquetas de volume que o SAX Separação gera ao terminar a conferência e informar os volumes (uma por volume, n/total, com o peso e as medidas de cada volume quando o modelo as mostra). A lista mostra os modelos de pedido por volume ativos de todas as empresas e os desta (Parâmetros > Configurações de etiquetas). "Modelo padrão de pedido por volume": vale o modelo marcado como padrão de pedido — de início, o "Correios - pedido (por volume)" — e, se o padrão não for por volume, o primeiro modelo de pedido por volume. Se o modelo escolhido for inativado depois, também vale o padrão. (Só no SAX Web e no SAX Separação.)' },
};

// Cálculo de impostos do SAX Web (services/fiscal/tributacao/; docs/fiscal/levantamento/00_decisoes.md, pontos do fiscal
// aprovados em 11/11/2026). formato 'ufs' = texto com siglas de UF separadas por vírgula, conferidas e gravadas em
// maiúsculas (controllers/parametro/parametros_sistema.js).
const UFS_BRASIL = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const FISCAL_SISTEMA = {
	// Desktop: Parâmetros do sistema > aba Venda, "Cálculo DIFAL Interestadual" (Parametros.pas: rgCalculoDIFAL, FIXO/REGRA/
	// ZERO). Vazio no banco: o cálculo usa REGRA (services/fiscal/tributacao/produtos.js); a tela do desktop o mostra
	// como ZERO e, ao gravar, grava ZERO. Aqui a opção "por regra" vem primeiro para o vazio aparecer como o cálculo usa.
	CALCULO_DIFAL_INTERESTADUAL: { tipo: 'lista', opcoes: { REGRA: 'Calcular pela regra de ICMS', FIXO: 'Alíquota fixa (calcula como "pela regra")', ZERO: 'Não calcular (DIFAL zerado)' }, rotulo: 'Cálculo do DIFAL interestadual', ajuda: 'Como calcular o DIFAL (diferencial de alíquota do ICMS que vai para o estado de destino) na venda a consumidor final não contribuinte de outro estado, quando a regra de ICMS do produto pede o DIFAL. "Calcular pela regra de ICMS": a alíquota interna, a incidência e a base (única ou dupla) vêm da regra de ICMS do produto; o DIFAL e o FCP do destino são calculados e somados na nota. "Alíquota fixa": no cálculo de impostos do SAX Web e do aplicativo vale igual a "pela regra" (a alíquota do DIFAL é sempre a da regra). "Não calcular": a nota leva a base e as alíquotas do DIFAL, mas o valor do DIFAL e o do FCP do destino ficam zerados — use só se a empresa não precisar recolher o DIFAL (confira com o contador). Vale para todas as empresas, nos orçamentos, pedidos e no cálculo de impostos do SAX Web e do aplicativo. É o mesmo parâmetro do SAX desktop (Parâmetros do sistema > aba Venda, "Cálculo DIFAL Interestadual"), que o usa na nota fiscal; lá, "Alíquota fixa" troca a alíquota da regra pela alíquota interna do estado de destino e "Não calcular" zera também a alíquota interna. Sem valor gravado, o SAX Web calcula pela regra, mas a tela do SAX desktop mostra "ZERO" e, se for gravada lá, passa a gravar "ZERO".' },
	difal_ufs_fcp_divisor: { tipo: 'texto', formato: 'ufs', max: 110, padrao: '', tabela: 'parametros_web', rotulo: 'UFs que somam o FCP na alíquota do divisor da base dupla do DIFAL', ajuda: 'Siglas das UFs de destino, separadas por vírgula (ex.: RJ, MG), em que o DIFAL com base dupla (LC 190/2022) é calculado dividindo pela alíquota interna somada ao FCP do destino. Vale na venda a consumidor final não contribuinte de outro estado, quando a regra de ICMS do produto pede o DIFAL com base dupla e há regra de FCP para a UF: a base fica (valor − ICMS interestadual) ÷ (1 − (alíquota interna + FCP)), e o DIFAL e o FCP do destino são calculados sobre ela. Nas UFs fora da lista (e com o campo em branco, o padrão), o divisor é 1 − alíquota interna, sem o FCP. Confira com o contador a regra de cada estado de destino. Vale para todas as empresas, nos orçamentos, pedidos e no cálculo de impostos do SAX Web e do aplicativo. (Só no SAX Web: o SAX desktop sempre divide sem o FCP.)' },
	ibscbs_base_icms_ufs: { tipo: 'texto', formato: 'ufs', max: 110, padrao: '', tabela: 'parametros_web', rotulo: 'UFs em que o IBS e a CBS entram na base do ICMS (notas a partir de 01/01/2027)', ajuda: 'Siglas das UFs das empresas (filiais), separadas por vírgula (ex.: PR), em que o IBS (estadual e municipal) e a CBS destacados no item entram na base de cálculo do ICMS, do ICMS a subtrair e do ICMS-ST (a pauta não muda) nas notas, pedidos e orçamentos com emissão a partir de 01/01/2027; o DIFAL e o FCP acompanham a base do ICMS. A base do IBS e da CBS continua sendo o valor do item menos o desconto e o ICMS, e o cálculo é refeito até os dois valores fecharem. Na devolução com a nota de origem vale a data da nota de origem (nota de 2026 devolvida em 2027 fica como a origem). Com o campo em branco (padrão), nenhuma UF: o IBS e a CBS ficam fora da base do ICMS. No Paraná, a Consulta 48/2026 da SEFA-PR orienta incluir; confira com o contador a regra de cada estado. Vale no cálculo de impostos do SAX Web e do aplicativo (orçamentos, pedidos e notas). (Por enquanto só no SAX Web: o SAX desktop ainda calcula o ICMS sem o IBS e a CBS na base.)' },
};

// Veículos (VENDAS/VEICULOS.pas, CADVEICULOS.pas, HistoricoVeicular.pas e as ordens de serviço do veículo,
// CadOrdemServicoEquipamentos.pas). O cadastro, o histórico, as marcas (Marcas.pas) e os modelos (Modelos.pas) não leem
// parâmetros; só a ordem de serviço lê estes dois.
const NA_OS_VEICULO = ' Na ordem de serviço do veículo (Cadastros > Veículos > Mais ações > Ordens de serviço)';
const VEICULOS_SISTEMA = {
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: `Qual código do produto o SAX desktop aceita ao digitar o produto na ordem de serviço do veículo (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto da ordem é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)` },
};
const VEICULOS_EMPRESA = {
	DECIMAL_PROD_QTDE_COMPRAS: { ...PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS, ajuda: `${PRECOS_EMPRESA.DECIMAL_PROD_QTDE_COMPRAS.ajuda}${NA_OS_VEICULO}, é o número de casas da quantidade dos produtos e serviços; no SAX Web vale até 2 casas (o limite do campo no banco) e a empresa é a do login. (O SAX desktop mostra estas casas, mas grava só a parte inteira da quantidade.)` },
};

// Relatório de produtos pendentes (desktop VENDAS/RelProdVendidos.pas; Vendas > Relatórios gerenciais > Produtos pendentes
// do SAX Web): parâmetros que a tela lê, cada um no nível em que o desktop grava
const NOS_PENDENTES = ' No relatório de produtos pendentes';
const PENDENTES_SISTEMA = {
	DESCRICAO_IDENTIFICACAO_1: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1.ajuda}${NOS_PENDENTES} (SAX desktop e SAX Web), é o nome da opção de código do produto (desktop) e da coluna e do campo do filtro avançado (SAX Web); em branco, "Identificação 1".` },
	DESCRICAO_IDENTIFICACAO_2: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2.ajuda}${NOS_PENDENTES} (SAX desktop e SAX Web), é o nome da opção de código do produto (desktop) e da coluna e do campo do filtro avançado (SAX Web); em branco, "Identificação 2".` },
};
const PENDENTES_EMPRESA = {
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NOS_PENDENTES} (SAX desktop e SAX Web), é o número de casas das quantidades pendente, estoque e atendida; em branco, vale a casa decimal da quantidade da empresa. No SAX Web vale a empresa do CNPJ do login (ou a primeira ativa).` },
	DECIMAL_PROD_UNIT_VENDAS: { ...ETIQUETAS_EMPRESA.DECIMAL_PROD_UNIT_VENDAS, ajuda: `Casas decimais dos valores unitários (preços e custos) nas vendas desta empresa.${NOS_PENDENTES} (SAX desktop e SAX Web), é o número de casas do último custo; em branco, vale a casa decimal do valor unitário da empresa. No SAX Web vale a empresa do CNPJ do login (ou a primeira ativa).` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda}${NOS_PENDENTES} (SAX desktop e SAX Web), com "Livraria" o filtro, a coluna e o campo de marca passam a se chamar "Editora/Marca".` },
};
const NOS_SEM_MOVIMENTO = ' No relatório de produtos sem movimentação';
const SEM_MOVIMENTO_SISTEMA = {
	DESCRICAO_IDENTIFICACAO_1: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1.ajuda}${NOS_SEM_MOVIMENTO} (SAX Web), é o nome da coluna e do campo do filtro avançado; em branco, "Identificação 1".` },
	DESCRICAO_IDENTIFICACAO_2: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2.ajuda}${NOS_SEM_MOVIMENTO} (SAX Web), é o nome da coluna e do campo do filtro avançado; em branco, "Identificação 2".` },
};
const SEM_MOVIMENTO_EMPRESA = {
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NOS_SEM_MOVIMENTO} (SAX Web), é o número de casas das quantidades (estoque atual e anterior, compras, vendas e outras saídas, na unidade base); em branco, vale a casa decimal da quantidade da empresa. Vale a empresa do CNPJ do login (ou a primeira ativa). O relatório não tem regra própria: o desktop só usa a razão social no cabeçalho.` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda}${NOS_SEM_MOVIMENTO} (SAX Web), com "Livraria" o filtro, a coluna e o campo de marca passam a se chamar "Editora/Marca".` },
};

// Planilha do estoque geral (VENDAS/RelEstoqueGeral.pas do desktop, relatório 061; Compras > Estoque > Relatórios > Planilha do estoque geral do SAX Web)
const NA_PLANILHA = ' Na planilha do estoque geral';
const PLANILHA_SISTEMA = {
	FORMULA_ESTOQUE_REAL: { ...SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL, ajuda: `${SOLICITACOES_SISTEMA.FORMULA_ESTOQUE_REAL.ajuda}${NA_PLANILHA} (SAX desktop e SAX Web), é a conta da coluna "Estoque real", da situação do estoque pelo real e do total "custo médio × estoque real", somando os setores escolhidos.` },
	DESCRICAO_IDENTIFICACAO_1: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1.ajuda}${NA_PLANILHA} (SAX Web), é o nome da coluna e do campo do filtro avançado; em branco, "Identificação 1".` },
	DESCRICAO_IDENTIFICACAO_2: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2.ajuda}${NA_PLANILHA} (SAX Web), é o nome da coluna e do campo do filtro avançado; em branco, "Identificação 2".` },
};
const PLANILHA_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NA_PLANILHA} (SAX desktop e SAX Web), é o número de casas das quantidades (estoques, movimentos e vendas). Vale a empresa escolhida no filtro ou, sem ela, a do login.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda}${NA_PLANILHA} (SAX desktop e SAX Web), é o número de casas do preço da tabela e dos custos unitários. Vale a empresa escolhida no filtro ou, sem ela, a do login.` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda}${NA_PLANILHA} (SAX Web), com "Livraria" o filtro, a coluna e o campo de marca passam a se chamar "Editora/Marca".` },
};

// Relatório de pedidos por produto (VENDAS/PedidosProduto.pas do desktop; Vendas > Relatórios gerenciais > Pedidos por produto do SAX Web)
const NOS_PEDIDOS_PRODUTO = ' No relatório de pedidos por produto';
const PEDIDOS_PRODUTO_SISTEMA = {
	COD_PROD_OUTROS: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Nº do fabricante', 2: 'Nº original', 3: 'Outro código', 4: 'Referência' }, rotulo: 'Código digitado no campo de produto', ajuda: `Qual código do produto o SAX desktop aceita ao digitar o produto nas telas de lançamento.${NOS_PEDIDOS_PRODUTO} do desktop, é o código digitado na lista de produtos do filtro. (Só no SAX desktop: no SAX Web os produtos do filtro são escolhidos na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)` },
};
const PEDIDOS_PRODUTO_EMPRESA = {
	DECIMAL_PROD_QTDE_VENDAS: { ...ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS, ajuda: `${ESTOQUE_EMPRESA.DECIMAL_PROD_QTDE_VENDAS.ajuda}${NOS_PEDIDOS_PRODUTO} (SAX desktop e SAX Web), é o número de casas das quantidades (pedida, saldo a atender, separada e faturada) na tela e nos relatórios; em branco, vale a casa decimal da quantidade da empresa (sem nenhuma, 3). No SAX Web vale a empresa do CNPJ do login (ou a primeira ativa).` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda}${NOS_PEDIDOS_PRODUTO} (SAX desktop e SAX Web), com "Livraria" o filtro de marca passa a se chamar "Editora/Marca"; com "Oficina", o desktop chama os códigos do produto de "Nº do fabricante" e "Nº original" (no SAX Web as colunas mostram os dois nomes: "Cód. de barras / nº do fabricante" e "Referência / nº original").` },
};

// Relatório de vendas, custos e lucros (VENDAS/RelVendaCustoLucroProd.pas do desktop, relatório 321; Vendas > Relatórios gerenciais > Vendas, custos e lucros do SAX Web)
const NO_VCL = ' No relatório de vendas, custos e lucros';
const VCL_SISTEMA = {
	DESCRICAO_IDENTIFICACAO_1: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_1.ajuda}${NO_VCL} do desktop, é o nome da opção "Codificação do produto" que mostra este código na coluna Código. (Só no SAX desktop: no SAX Web o produto aparece com o código interno e o nº do fabricante na linha de baixo.)` },
	DESCRICAO_IDENTIFICACAO_2: { ...PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2, ajuda: `${PRODUTOS_SISTEMA.DESCRICAO_IDENTIFICACAO_2.ajuda}${NO_VCL} do desktop, é o nome da opção "Codificação do produto" que mostra este código na coluna Código. (Só no SAX desktop.)` },
	CORES: { ...PPCP_SISTEMA.CORES, ajuda: `Com 1, as grades das telas do SAX desktop (entre elas a do relatório de vendas, custos e lucros) usam o estilo moderno; com outro valor, o estilo clássico. Só muda a aparência. (Só no SAX desktop: o SAX Web tem um visual único.)` },
};
const VCL_EMPRESA = {
	DIAS_VISTA: { tipo: 'numero', min: 0, max: 999, rotulo: 'Dias para a venda contar como à vista', ajuda: `Prazo, em dias, até o qual a venda conta como "à vista": a nota cuja última parcela vence em até estes dias depois da emissão (ou que não gerou contas a receber) é à vista; as demais, a prazo.${NO_VCL} (SAX desktop e SAX Web), vale para o agrupamento "À vista / a prazo". No SAX Web conta a partir da data de emissão da nota e usa os dias da empresa da nota (o desktop comparava com a data de hoje).` },
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_VCL} (SAX desktop e SAX Web), é o número de casas das quantidades na grid, nos totais e na exportação. No SAX Web vale a empresa escolhida no filtro da tela ou, sem ela, a do login (sem o parâmetro preenchido, 3 casas).` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda}${NO_VCL} (SAX desktop e SAX Web), é o número de casas do preço médio, do preço de tabela médio e do custo unitário médio. No SAX Web vale a empresa escolhida no filtro da tela ou, sem ela, a do login (sem o parâmetro preenchido, 2 casas).` },
	SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda}${NO_VCL} (SAX desktop e SAX Web), com "Livraria" o filtro e o agrupamento de marca passam a se chamar "Editora/Marca".` },
};

// Ranqueamento de vendas (SAX desktop: Configurações > Supervisor > Parâmetros Ranqueamento de Vendas,
// u_cadastroParametrosRanqueVendas.pas; tabelas principal.parametros_ranquevendas e _transacao, utils/parametros_ranque.js).
// Valem para todas as empresas. Lidos pelo Ranqueamento de Vendas e pelo Ranqueamento de Vendas em Tempo Real, no SAX
// desktop e no SAX Web (Vendas > Ranqueamento de Vendas); o Dashboard de metas tem as opções de cálculo de cada meta.
const NO_RANQUE = ' Vale no Ranqueamento de Vendas e no Ranqueamento de Vendas em Tempo Real (SAX desktop e SAX Web).';
const RANQUE_SISTEMA = {
	ranque_descontar_devolucoes: { ...SN, padrao: 'N', tabela: 'parametros_ranquevendas', coluna: 'DESCONTAR_DEVOLUCOES', rotulo: 'Descontar as devoluções', ajuda: `Com "Sim", as devoluções de venda do período (notas de entrada de devolução, na data de entrada) são descontadas das vendas de cada vendedor. Com transações de devolução na lista abaixo, só elas descontam; sem nenhuma, todas as devoluções de venda descontam.${NO_RANQUE}` },
	ranque_somar_frete: { ...SN, padrao: 'N', tabela: 'parametros_ranquevendas', coluna: 'SOMAR_FRETE', rotulo: 'Somar o frete', ajuda: `Com "Sim", o frete dos itens entra no valor vendido (e no valor devolvido). Com "Não", vale só o valor dos produtos menos os descontos.${NO_RANQUE}` },
	ranque_exibir_apelido: { ...SN, padrao: 'N', tabela: 'parametros_ranquevendas', coluna: 'EXIBIR_APELIDO_VENDEDOR', rotulo: 'Mostrar o apelido do vendedor', ajuda: `Com "Sim", o ranking mostra o apelido do vendedor (cadastro do colaborador) no lugar do nome; quem não tem apelido aparece com o nome.${NO_RANQUE}` },
	ranque_casas_decimais: { tipo: 'lista', opcoes: { 0: '9.999 (sem casas)', 1: '9.999,0', 2: '9.999,00', 3: '9.999,000', 4: '9.999,0000' }, padrao: '2', tabela: 'parametros_ranquevendas', coluna: 'QTDE_CASAS_DECIMAIS', rotulo: 'Casas decimais dos valores', ajuda: `Quantas casas decimais os valores do ranking mostram (as somas são truncadas nelas no SAX desktop).${NO_RANQUE}` },
	ranque_divisor: { tipo: 'lista', opcoes: { 1: 'Valores inteiros (sem dividir)', 10: 'Dividir por 10', 100: 'Dividir por 100', 1000: 'Dividir por 1.000 (em milhares)', 10000: 'Dividir por 10.000' }, padrao: '1', tabela: 'parametros_ranquevendas', coluna: 'DIVISOR_EXIBICAO_VALORES', rotulo: 'Divisor para reduzir os valores', ajuda: `Divide todos os valores do ranking (vendas, metas, mínimo, pedidos) para caberem na tela da TV: com 1.000, uma venda de R$ 152.300,00 aparece como 152,30. O valor mínimo abaixo é informado em reais e também é dividido.${NO_RANQUE}` },
	ranque_tipo_minimo: { tipo: 'lista', opcoes: { FIXO: 'Valor mínimo fixo (abaixo)', CADASTRO_METAS: 'Proporcional à meta do vendedor (Metas de Vendas)' }, padrao: 'FIXO', tabela: 'parametros_ranquevendas', coluna: 'TIPO_VENDA_PROPORCIONAL', rotulo: 'Mínimo de venda esperado', ajuda: `De onde vem o mínimo que o vendedor deveria ter vendido até hoje (abaixo dele, a venda fica em vermelho): o valor mínimo fixo do mês, proporcional aos dias úteis já decorridos, ou a meta do vendedor cadastrada em Metas de Vendas, também proporcional aos dias úteis. Vendedor sem meta usa o valor fixo.${NO_RANQUE}` },
	ranque_valor_minimo: { tipo: 'moeda', min: 0, max: 99999999.99, padrao: 0, tabela: 'parametros_ranquevendas', coluna: 'VALOR_MINIMO_VENDA', rotulo: 'Valor mínimo de venda do mês (R$)', ajuda: `Venda mínima esperada de cada vendedor no mês. No dia, vale este valor dividido pelos dias úteis do mês; na semana e no mês, multiplicado pelos dias úteis já decorridos. Com zero, ninguém fica abaixo do mínimo (salvo pela meta).${NO_RANQUE}` },
	ranque_transacoes: { tipo: 'transacoes_ranque', max: 500, padrao: '', tabela: 'parametros_ranquevendas_transacao', rotulo: 'Transações que entram no ranking', ajuda: `Transações de venda (e de devolução de venda) consideradas no ranking, por empresa. Em branco, entram todas as transações de venda e todas as devoluções de venda. Com transações de venda na lista, só elas contam como venda; com transações de devolução, só elas descontam.${NO_RANQUE}` },
};

// Financeiro: relatório de recebimentos (FINANCEIRO/forms_relatorio/u_relRecebimentos.pas, menu 375)
const REL_RECEBIMENTOS_SISTEMA = {
	FILTRO_SITUACAO_CONTA_RECEBER: { tipo: 'lista', opcoes: { OPCAO_UNICA: 'Uma situação por vez', OPCAO_MULTIPLA: 'Várias situações juntas' }, rotulo: 'Filtro de situação dos recebimentos', ajuda: 'No relatório de recebimentos do SAX desktop, se o filtro de situação (recebidos, pendentes, perdidos, caução, cartório) aceita uma situação por vez ou várias juntas. Só vale no desktop: no SAX Web o filtro de situação sempre aceita várias situações (o padrão é Pendentes).' },
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} No relatório de recebimentos (desktop e SAX Web: filtro "Empresa", totalizar por empresa e coluna Empresa), as empresas aparecem com este nome.` },
	EXIBIR_NOME_CLI_FOR: { tipo: 'lista', opcoes: { R: 'Razão social', F: 'Nome fantasia' }, rotulo: 'Nome do cliente no relatório de recebimentos', ajuda: 'Qual nome do cliente aparece em destaque no relatório de recebimentos do SAX Web (o outro aparece abaixo); na tela, o usuário pode trocar para o outro nome. É o mesmo parâmetro que escolhe o nome do fornecedor no contas a pagar.' },
};

// Financeiro > Relatórios gerenciais > Relatório de pagamentos (FINANCEIRO/forms_relatorio/u_relPagamentos.pas do desktop)
const REL_PAGAMENTOS_SISTEMA = {
	EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} No relatório de pagamentos (desktop e SAX Web: filtro "Empresa", totalizar por empresa e coluna Empresa), as empresas aparecem com este nome.` },
	EXIBIR_NOME_CLI_FOR: { tipo: 'lista', opcoes: { R: 'Razão social', F: 'Nome fantasia' }, rotulo: 'Nome do fornecedor no relatório de pagamentos', ajuda: 'Qual nome do fornecedor aparece em destaque no relatório de pagamentos do SAX Web (o outro aparece abaixo); na tela, o usuário pode trocar para o outro nome. É o mesmo parâmetro que escolhe o nome do fornecedor no contas a pagar e o do cliente no relatório de recebimentos.' },
};

// Contábil: plano contábil (FINANCEIRO/forms_consulta/u_consultaPlanoContabil.pas e o cadastro do plano financeiro do desktop)
const CONTABIL_SISTEMA = {
	PLANO_IDENTICO: { ...SN, rotulo: 'Plano contábil idêntico ao plano financeiro', ajuda: 'Com "Sim", o plano contábil é uma cópia do plano financeiro: cada conta incluída ou alterada no plano financeiro (Financeiro > Cadastros > Plano Financeiro no SAX Web, ou no SAX desktop, com o módulo Contábil liberado) é copiada para o plano contábil com o mesmo código reduzido, e as contas dos lotes contábeis são as do plano financeiro. Por isso, no plano contábil (Contábil e Escrita > Cadastros > Plano contábil no SAX Web, e no SAX desktop) os botões Novo, Editar e Excluir ficam bloqueados: a conta é incluída, alterada ou excluída no plano financeiro. Com "Não", o plano contábil é cadastrado à parte, na própria tela, no padrão 00.00.000.000.0000.0000 (uma conta superior para cada nível), sem ligação automática com o plano financeiro.' },
};
// Contábil e Escrita > Contabilidade > Lote de lançamentos, Relatório razão e Relatório diário (lote contábil,
// CONTABIL/forms_relatorio/u_relRazaoContabil.pas e u_relDiarioContabil.pas do desktop): parâmetros do sistema que as telas leem
const CONTABIL_LANCAMENTOS_SISTEMA = {
	EXIGIR_EMPRESA: { ...IMOBILIARIA_SISTEMA.EXIGIR_EMPRESA, ajuda: 'Em Contábil e Escrita > Contabilidade > Lote de lançamentos (SAX desktop e SAX Web), com "Sim" o lote novo já vem com a empresa do login (a competência sugerida é a primeira aberta depois da última encerrada dessa empresa); com "Não", o lote novo vem sem empresa quando o usuário tem mais de uma liberada. No Relatório razão (SAX desktop e SAX Web), com "Sim" a empresa é obrigatória e a tela já abre com a do login; com "Não", o razão pode sair com todas as empresas liberadas ao usuário, cada conta separada por empresa. No Relatório diário, com "Sim" a tela já abre com a empresa do login e ela é obrigatória (no SAX desktop o diário sempre precisa da empresa); com "Não", no SAX Web o diário pode sair com todas as empresas liberadas, cada empresa no seu livro.' },
};
// Contábil e Escrita > Inventário > Inventários (CONTABIL/Inventarios.pas, DigitInvent.pas e RelInventario.pas e
// _Shared/CadInventario.pas do desktop). Parâmetros que a tela lê, cada um no nível em que o desktop grava.
const NO_INVENTARIO = ' Nos inventários';
const INVENTARIOS_SISTEMA = {
	INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda}${NO_INVENTARIO} (SAX desktop e SAX Web), o custo digitado no item de um produto indexado é gravado multiplicado pelo índice (e a tela mostra o gravado dividido por ele), o custo médio do item incluído à mão e a correção dos custos pelo último custo também são multiplicados pelo índice. No SAX Web, com o índice 0 o custo é gravado sem correção (o desktop gravava zero ou dava erro ao dividir).` },
	COD_PROD_OUTROS: { ...ACERTOS_SISTEMA.COD_PROD_OUTROS, ajuda: 'Qual código do produto o SAX desktop aceita ao digitar o produto nos itens do inventário (e em outras telas de lançamento). (Só no SAX desktop: no SAX Web o produto do item é escolhido na busca de produtos, que procura ao mesmo tempo por nome, código, referência, nº do fabricante e código de barras.)' },
};
const INVENTARIOS_EMPRESA = {
	DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda}${NO_INVENTARIO} (SAX desktop e SAX Web), é o número de casas da quantidade digitada nos itens do inventário da empresa e da quantidade no livro de inventário; unidade não fracionável aceita só número inteiro. Na Correção inventário SPED, as quantidades aparecem com estas casas (vale a empresa do inventário), e no relatório Posição do estoque inventariado (Relatórios gerenciais) o saldo é arredondado e mostrado com elas, na empresa escolhida: "estoque zerado" é o saldo que aparece como zero.` },
	DECIMAL_PROD_UNIT: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_UNIT.ajuda}${NO_INVENTARIO}, os custos dos itens e do livro de inventário aparecem com estas casas.` },
};
/*
 * CRM: tela "Parâmetros CRM" do SAX desktop (CRM > Configurações > Parâmetros gerais), por empresa, na tabela
 * crm_parametros (services/parametro/crm_parametros.js). Cada item é o código de um cadastro do CRM, escolhido numa
 * lista (`tipo: 'crm_vinculo'`, `fonte`); "Em branco" grava NULL (o desktop gravava 0).
 */
// Os parâmetros do CRM valem também para os leads do SAX Web (CRM e BI > Leads; controllers/crm/lead.js)
const CRM_EMPRESA = {
	crm_status_encerramento: {
		tipo: 'crm_vinculo', fonte: 'status_oportunidade', tabela: 'crm_parametros', coluna: 'STATUS_ENCERRA_TAREFA',
		rotulo: 'Status da oportunidade ao encerrar a estratégia',
		ajuda: 'Quando a oportunidade passa para uma fase que encerra a estratégia (fase marcada com "CRM: encerra a estratégia" no cadastro de Status), ela recebe este status de oportunidade e a data de término. Em branco, a fase muda e a oportunidade continua com o status que tinha. A lista vem de CRM e BI > Configurações > Status de oportunidades. Vale só para as oportunidades: o lead usa a "Situação do lead ao encerrar a estratégia". (No SAX desktop vale na troca de fase pelos Detalhes da oportunidade; lá, em branco, a oportunidade ficava sem status.)',
	},
	crm_estrategia_padrao: {
		tipo: 'crm_vinculo', fonte: 'estrategia', tabela: 'crm_parametros', coluna: 'estrategia_padrao',
		rotulo: 'Estratégia padrão dos leads',
		ajuda: 'Estratégia (sequência de fases) que já vem escolhida no cadastro de um lead novo no SAX Web (CRM e BI > Leads > Novo lead), e a dada aos leads que entram sem estratégia no SAX desktop: os importados da integração antiga do SAX Web e os cadastrados pelo botão Indicações. O lead começa na primeira fase dela. Só aparecem as estratégias desta empresa (CRM e BI > Cadastros > Estratégias).',
	},
	crm_evento_padrao: {
		tipo: 'crm_vinculo', fonte: 'evento', tabela: 'crm_parametros', coluna: 'evento_padrao',
		rotulo: 'Evento padrão das indicações',
		ajuda: 'Evento (de onde veio o contato) gravado nos leads cadastrados pelo botão Indicações dos detalhes do lead (no SAX Web, as indicações chegam na próxima etapa dos leads). Também é o evento que já vem escolhido nas oportunidades novas desta empresa. A lista vem de CRM e BI > Cadastros > Eventos.',
	},
	crm_fase_vendedor: {
		tipo: 'crm_vinculo', fonte: 'fase', tabela: 'crm_parametros', coluna: 'fase_vendedor',
		rotulo: 'Fase sugerida ao atribuir vendedor',
		ajuda: 'No SAX Web, é a fase sugerida em "Atribuir vendedor" (CRM e BI > Leads, nos leads escolhidos ou em Mais ações) e a fase em que o lead fica quando a atribuição troca a estratégia sem escolher a fase (se ela não fizer parte da nova estratégia, vale a primeira fase). No SAX desktop, é a fase em que começam os leads cadastrados pelo botão Indicações (lá o rótulo é "Fase padrão ao atribuir vendedor", mas a atribuição mantém a fase escolhida na hora). A lista traz os Status marcados como "CRM: fase".',
	},
	crm_situacao_vendedor: {
		tipo: 'crm_vinculo', fonte: 'situacao_lead', tabela: 'crm_parametros', coluna: 'SITUACAO_PADRAO_VENDEDOR',
		rotulo: 'Situação do lead ao atribuir vendedor',
		ajuda: 'Situação que o lead recebe quando um vendedor é atribuído a ele (Atribuir vendedor, na lista de leads do SAX Web e do SAX desktop). Vale a empresa da estratégia do lead. Em branco, a situação não muda. A lista traz os Status marcados como "CRM: situação do lead".',
	},
	crm_situacao_encerra_lead: {
		tipo: 'crm_vinculo', fonte: 'situacao_lead', tabela: 'crm_parametros', coluna: 'SITUACAO_ENCERRA_LEAD',
		rotulo: 'Situação do lead ao encerrar a estratégia',
		ajuda: 'Quando o lead passa para uma fase que encerra a estratégia (fase marcada com "CRM: encerra a estratégia" no cadastro de Status), ele recebe esta situação e a data de término da estratégia. Vale a empresa da estratégia do lead. Em branco, a fase muda e a situação do lead continua a mesma. A lista traz os Status marcados como "CRM: situação do lead". (Só no SAX Web: o SAX desktop gravava no lead o status de oportunidade de "Status da oportunidade ao encerrar a estratégia".)',
	},
	DDD_PADRAO_IMPORTACAO_LEADS: {
		tipo: 'texto', max: 2, rotulo: 'DDD padrão na importação de leads',
		ajuda: 'Na importação de leads por planilha (CRM e BI > Leads > Importar, no SAX Web e no SAX desktop), os telefones que vêm sem DDD recebem este DDD (dois dígitos, ex.: 43). Vale a empresa da estratégia escolhida na importação. Em branco ou "00", os telefones sem DDD não são importados e a linha mostra o aviso. No SAX Web, o 9 só é acrescentado em número de celular com 8 dígitos (o SAX desktop acrescentava também nos fixos).',
	},
	crm_lead_dias_vencimento: {
		tipo: 'numero', min: 0, max: 3650, padrao: 30, tabela: 'empresa_parametros', rotulo: 'Dias até o vencimento do lead',
		ajuda: 'O vencimento de um lead novo já vem preenchido com a data de hoje mais estes dias (pode ser mudado no cadastro). Lead vencido só aparece para quem tem a permissão "Visualizar Leads vencidos" (191.12). As atribuições de vendedor, operador e captador não mudam o vencimento, salvo se ele for informado nelas. Vale a empresa da estratégia do lead. Com zero, o vencimento vem com a data de hoje. (Só no SAX Web.)',
	},
};

/*
 * CRM, parâmetros do sistema (principal.parametros; no SAX desktop, Parâmetros do sistema > CRM): o que vale para as
 * oportunidades que já geraram orçamento, pedido, contrato ou O.S. (controllers/crm/oportunidade_regras.js).
 */
const CRM_SISTEMA = {
	ALTERAR_OPORTUNIDADE_PEDIDO: {
		tipo: 'sn', rotulo: 'Permitir alterar a oportunidade depois do pedido',
		ajuda: 'Com "Não", a oportunidade que já gerou um orçamento, pedido, contrato ou O.S. não pode mais ser alterada (dados, produtos, serviços e concorrentes), no SAX Web e no SAX desktop. A fase e as notas continuam podendo ser mudadas, para acompanhar a negociação até o fim. Com "Sim", a oportunidade continua podendo ser alterada.',
	},
	MULTIPLOS_PEDIDOS_OPORTUNIDADE: {
		tipo: 'sn', rotulo: 'Permitir mais de um pedido por oportunidade',
		ajuda: 'Com "Não", cada oportunidade pode gerar um só orçamento, pedido, contrato ou O.S.: a segunda tentativa é recusada com o aviso de que a oportunidade já gerou um pedido. Com "Sim", a mesma oportunidade pode gerar vários. Vale no SAX desktop e no SAX Web (Oportunidades > Mais ações > Gerar orçamento, contrato ou O.S.).',
	},
	CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO: {
		tipo: 'sn', rotulo: 'Encerrar tarefa do CRM sem observação',
		ajuda: 'Com "Não", ao concluir uma tarefa ligada a uma oportunidade ou a um lead o SAX Web pede a observação de encerramento (o que foi feito ou o resultado do contato), que fica registrada na linha do tempo da tarefa; no SAX desktop, o texto de encerramento da tarefa do CRM passa a ser obrigatório. Com "Sim", a tarefa pode ser concluída sem observação. Não vale para as tarefas de projeto.',
	},
	CRM_APONTAMENTO_CODIGO_BARRAS_COLABORADOR: {
		tipo: 'sn', rotulo: 'Apontamento direto de tarefas pelo código de barras do colaborador',
		ajuda: 'Com "Sim", o apontamento direto das tarefas do CRM exige a leitura do código de barras do colaborador (não aceita digitar o código). (Só no SAX desktop: as tarefas do CRM no SAX Web não têm apontamento de horas.)',
	},
};

// Contábil e Escrita > Contabilidade > Taxa de inadimplência (CONTABIL/u_relTaxaInadimplencia.pas do desktop, que fixava
// a conta 13 e as empresas 1 e 2 no código). Só do SAX Web, em empresa_parametros (script_taxa_inadimplencia.sql).
const CONTABIL_INADIMPLENCIA_EMPRESA = {
	inadimplencia_contas_faturamento: {
		tipo: 'texto', formato: 'contas_contabeis', max: 255, padrao: '', tabela: 'empresa_parametros',
		rotulo: 'Contas do faturamento (taxa de inadimplência)',
		ajuda: 'Códigos reduzidos das contas do plano contábil que formam o faturamento da empresa na Taxa de inadimplência (Contábil e Escrita > Contabilidade), separados por vírgula (ex.: 13 ou 13, 45). O faturamento de cada mês é a soma dos lançamentos contábeis a débito nessas contas na competência do lote, sem os lotes de apuração e de encerramento; conta sintética soma as analíticas abaixo dela. Em branco, a empresa aparece na taxa com o faturamento zerado e um aviso. Só vale no SAX Web: no SAX desktop o relatório usa sempre a conta 13 e as empresas 1 e 2.',
	},
};
// Contábil e Escrita > Escrita fiscal > SPED Fiscal (desktop CONTABIL/GerarSpedFiscal.pas; motor na API, docs/sped_fiscal/motor.md).
// Os códigos de receita e o perfil já existiam em empresas (desktop: Empresa > Parâmetros > SPED); vencimento, código da
// obrigação do E116 e conta do inventário são só do SAX Web (empresa_parametros, scripts_banco/script_sped_obrigacoes.sql).
const SPED_RECEITA = (registro, obrigacao) => `Código de receita da obrigação ${obrigacao}, informado no registro ${registro} do SPED Fiscal (EFD ICMS/IPI) como manda a legislação da UF (no Paraná, por exemplo, o código da GR-PR). Em branco, o arquivo não é gerado quando há valor a recolher: a validação pede o código. Vale no SAX desktop (Gerar SPED Fiscal) e no SAX Web.`;
const SPED_FISCAL_EMPRESA = {
	SPED_PERFIL_EMPRESA: { tipo: 'lista', opcoes: { A: 'A', B: 'B', C: 'C' }, padrao: 'A', rotulo: 'Perfil de apresentação do arquivo', ajuda: 'Perfil da empresa no SPED Fiscal (A, B ou C), definido pela SEFAZ da UF. Vem marcado na geração do arquivo, que pode trocar. No perfil C a conta contábil do inventário não é informada. Vale no SAX desktop e no SAX Web.' },
	SPED_E116: { tipo: 'texto', max: 20, rotulo: 'Código de receita do ICMS próprio', ajuda: SPED_RECEITA('E116', 'do ICMS próprio a recolher') },
	SPED_E250: { tipo: 'texto', max: 20, rotulo: 'Código de receita do ICMS ST', ajuda: SPED_RECEITA('E250', 'do ICMS da substituição tributária') },
	SPED_E316_DIFAL: { tipo: 'texto', max: 20, rotulo: 'Código de receita do DIFAL', ajuda: `${SPED_RECEITA('E316', 'do diferencial de alíquota (EC 87/2015) devido à UF de destino')} A geração aceita um código por UF nas opções; este vale quando a UF não tem um próprio. O desktop usava 100102 quando estava em branco; o SAX Web não usa código fixo.` },
	SPED_E316_FCP: { tipo: 'texto', max: 20, rotulo: 'Código de receita do FCP', ajuda: `${SPED_RECEITA('E316', 'do Fundo de Combate à Pobreza da UF de destino')} O desktop usava 100137 quando estava em branco; o SAX Web não usa código fixo.` },
	SPED_REG1926: { tipo: 'texto', max: 20, rotulo: 'Código de receita da apuração em separado', ajuda: SPED_RECEITA('1926', 'das apurações em separado (sub-apuração do ICMS)') },
	sped_dia_venc_icms: { tipo: 'numero', min: 0, max: 31, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Dia do vencimento do ICMS próprio', ajuda: 'Dia do mês seguinte ao período em que vence o ICMS próprio, usado no vencimento das obrigações do E116 e do 1926 (se o mês tiver menos dias, vale o último). 0 = sem parâmetro: a geração usa o dia 10 e avisa. O desktop usava o último dia do mês do período, que o validador aceita mas não é o vencimento real. (Só no SAX Web.)' },
	sped_dia_venc_st: { tipo: 'numero', min: 0, max: 31, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Dia do vencimento do ICMS ST', ajuda: 'Dia do mês seguinte ao período em que vence o ICMS da substituição tributária (obrigações do E250). 0 = sem parâmetro: a geração usa o dia 10 e avisa. (Só no SAX Web.)' },
	sped_dia_venc_difal: { tipo: 'numero', min: 0, max: 31, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Dia do vencimento do DIFAL e do FCP', ajuda: 'Dia do mês seguinte ao período em que vencem o diferencial de alíquota e o FCP devidos às UFs de destino (obrigações do E316). 0 = sem parâmetro: a geração usa o dia 10 e avisa. (Só no SAX Web.)' },
	sped_cod_or_e116: { tipo: 'lista', opcoes: { '000': '000 - ICMS a recolher', '003': '003 - Antecipação do diferencial de alíquotas do ICMS', '004': '004 - Antecipação do ICMS da importação', '005': '005 - Antecipação tributária', '006': '006 - ICMS resultante da alíquota adicional dos itens incluídos no FCP', '090': '090 - Outras obrigações do ICMS' }, padrao: '000', tabela: 'empresa_parametros', rotulo: 'Código da obrigação do ICMS próprio', ajuda: 'Código da tabela 5.4 do SPED informado na obrigação do ICMS próprio a recolher (E116). Quase sempre 000. O débito especial, quando houver, sai à parte com o código 090. (Só no SAX Web.)' },
	sped_conta_inventario: { tipo: 'numero', min: 0, max: 99999999, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Conta contábil do inventário', ajuda: 'Código reduzido da conta do plano contábil (Contábil e Escrita > Plano contábil) em que o estoque está registrado, informada nos itens do inventário (H010) e no plano de contas do arquivo (0500). Obrigatória nos perfis A e B quando o arquivo leva o inventário; a geração pode trocar. 0 = sem conta. (Só no SAX Web; o desktop montava a conta pelo plano financeiro.)' },
};
// Vendas > Utilitários > Pesagem (Balança) (_Shared/Pesagem.pas e CadPesagem.pas do desktop; services/vendas/pesagem).
// A balança é lida pelo programa SAX Balança (repositório sax-separacao, modo balança) ou pelo XKEYBalancaSRV do desktop.
const PESAGEM_OBRIGATORIO = (campo) => `Com "Sim", a pesagem só é gravada com ${campo}, na Pesagem (Balança) do SAX Web e do SAX desktop.`;
const PESAGEM_MOSTRAR = (campo) => `Com "Sim", o campo ${campo} aparece no cadastro da pesagem, no SAX Web e no SAX desktop.`;
// Venda rápida do desktop (VENDAS/VendaRapida.pas e VendaRapidaConclusao.pas) e SAX PDV (frente de caixa do SAX
// Separação, rotas /pdv: services/vendas/pdv). O PDV grava pela nota de saída com o perfil da Venda rápida.
const NO_PDV = (texto) => ` No SAX PDV: ${texto}`;
const VENDA_RAPIDA_SISTEMA = {
	COD_PROD_VENDARAPIDA: { tipo: 'lista', opcoes: { 0: 'Código do produto', 1: 'Código do fabricante', 2: 'Código original', 3: 'Outro código', 4: 'Referência da grade' }, rotulo: 'Campo de busca inicial do produto', ajuda: `Campo em que a Venda rápida do desktop começa procurando o código digitado ou lido. Com "Referência da grade", a descrição do item segue o parâmetro da empresa "Descrição do item lido pela referência".${NO_PDV('não se aplica: o código é procurado em todos os campos (referência da grade, embalagem, código do fabricante, código, original, outro código e etiqueta de balança).')}` },
	PRECO_CLI: { ...SN, rotulo: 'Consulta de produtos com o preço do cliente', ajuda: `Na consulta de produtos aberta pela Venda rápida do desktop, com "Sim" os preços mostrados já são os do cliente da venda; com "Não", os da tabela.${NO_PDV('a busca por nome mostra sempre o preço que será cobrado do cliente da venda.')}` },
	UTILIZA_FATORES_FAT_ORC: { ...SN, rotulo: 'Usar os fatores de preço do cliente no faturamento', ajuda: `Aplica os fatores (acréscimo/desconto) do cadastro do cliente no preço dos itens da Venda rápida e do orçamento faturado no desktop.${NO_PDV('o preço vem do serviço único de preços, com os fatores do cliente como no orçamento do SAX Web.')}` },
	BAIXAR_PARCELAS_VENDA_RAPIDA: { tipo: 'sn', rotulo: 'Baixar as parcelas à vista da Venda rápida', ajuda: `Com "Sim", a Venda rápida do desktop já marca para baixar no caixa (ou na conta) as parcelas que vencem até hoje.${NO_PDV('não se aplica: o caixa aberto é obrigatório e as parcelas à vista (dinheiro, PIX e cartões) são sempre baixadas na hora; só o "a prazo" fica em aberto.')}` },
	TIPO_PGTO_FILIAL_ORCAMENTO: { tipo: 'sn', rotulo: 'Tipos de recebimento por empresa', ajuda: 'Com "Sim", a Venda rápida (desktop e SAX PDV) e o orçamento só oferecem os tipos de recebimento da empresa da venda. O tipo de cada título à vista sai do tipo da NFC-e: 01 (dinheiro), 17 (PIX), 03 (cartão de crédito) e 04 (cartão de débito); sem um tipo desses, vale o tipo de recebimento padrão do cliente.' },
	MULT_RECEBER: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Plano financeiro dos recebimentos da Venda rápida', ajuda: `Plano financeiro dos lançamentos de dinheiro, PIX e troco que a Venda rápida do desktop faz no caixa ao receber.${NO_PDV('o recebimento vai pelo serviço único de baixa, com o plano da transação e do tipo de recebimento, como no Caixa (Recebimentos) do SAX Web.')}` },
};
const VENDA_RAPIDA_EMPRESA = {
	CLIENTE_PADRAO: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Cliente padrão (código)', ajuda: 'Cliente que já vem na venda nova da Venda rápida (desktop e SAX PDV), no orçamento novo e em Créditos de clientes. Sem ele, o operador do SAX PDV precisa escolher o cliente a cada venda. Zero = nenhum.' },
	VENDA_RAPIDA_COM_ENTER: { tipo: 'lista', opcoes: { S: 'Incluir o item assim que o código é lido', N: 'Confirmar a quantidade antes de incluir' }, rotulo: 'Incluir o item ao ler o código', ajuda: 'Com "Incluir", o item entra na venda assim que o leitor manda o código (com quantidade 1 ou a do multiplicador). Com "Confirmar", o cursor vai para a quantidade. Vale na Venda rápida do desktop e no SAX PDV.' },
	PERMITE_ITENS_MULTIPLOS: { tipo: 'lista', opcoes: { S: 'Todos os usuários', P: 'Só com a permissão "Multiplica itens" (020.12)', N: 'Não aceitar' }, rotulo: 'Multiplicador na leitura (3*código)', ajuda: 'Permite digitar a quantidade antes do código, como 3*7891234567890, para incluir várias unidades de uma vez. Com "Só com a permissão", quem não tem a 020.12 precisa da senha do supervisor no SAX PDV. Vale na Venda rápida do desktop e no SAX PDV.' },
	ITENS_MULTIPLOS: { tipo: 'numero', min: 0, max: 99999, rotulo: 'Maior multiplicador aceito', ajuda: 'Maior quantidade aceita no multiplicador (3*código). Vale na Venda rápida do desktop e no SAX PDV.' },
	AVISO_GARANTIA: { ...SN, rotulo: 'Avisar item em garantia', ajuda: `Na Venda rápida do desktop, avisa quando o produto lido tem garantia e o cliente já comprou dentro do prazo dela.${NO_PDV('ainda não avisa (fica para uma próxima etapa).')}` },
	DESCR_REFER: { tipo: 'lista', opcoes: { P: 'Descrição do produto / referência', R: 'Só a descrição da referência' }, rotulo: 'Descrição do item lido pela referência da grade', ajuda: 'Texto do item quando o código lido é o de uma referência da grade (cor, tamanho...). Vale na Venda rápida do desktop e no SAX PDV.' },
	SEPAR_AUTO_EXPED: { tipo: 'sn', rotulo: 'Venda rápida já sai separada', ajuda: 'Com "Sim", a venda da Venda rápida (desktop e SAX PDV) já é gravada como separada (os itens com a quantidade separada), sem passar pela separação de pedidos.' },
	CONTA_PADRAO_PIX: { tipo: 'numero', min: 0, max: 99999999, rotulo: 'Conta que recebe o PIX (código)', ajuda: 'Conta movimento em que entra o valor recebido em PIX na Venda rápida (desktop e SAX PDV), no MDF-e e nos recebimentos sem outra conta informada. Sem ela, o SAX PDV não aceita PIX.' },
	COBR_FATURA: { tipo: 'sn', rotulo: 'Oferecer a impressão dos boletos ao concluir', ajuda: `Na Venda rápida do desktop, ao concluir uma venda que gera títulos, pergunta se imprime os documentos de cobrança das parcelas (boletos).${NO_PDV('não se aplica: o PDV imprime o cupom; boletos das vendas "a prazo" são impressos pela tela de Recebimentos.')}` },
	VENDA_RAPIDA_LABEL_GRANDE: { tipo: 'lista', opcoes: { NORMAL: 'Normal', GRANDE: 'Grande' }, rotulo: 'Tamanho dos totais na tela da Venda rápida', ajuda: 'Tamanho das letras do total e do item na Venda rápida do desktop. (Só no SAX desktop: o SAX PDV já mostra o total em destaque.)' },
	PDV_VENDA_OFFLINE: { tipo: 'sn', rotulo: 'SAX PDV: permitir vender sem conexão (offline)', ajuda: 'Com "Sim", as estações do SAX PDV marcadas para venda offline continuam vendendo quando a internet ou o servidor caem: a venda fica gravada na estação e é enviada assim que a conexão volta (a NFC-e sai em contingência). Com "Não", sem conexão o PDV não vende.' },
	// tipo 'tipo_recebimento': tipos de recebimento com a integração do PIX (controllers/parametro/parametros_sistema.js)
	pdv_pix_tipo_recebimento_id: { tipo: 'tipo_recebimento', min: 0, max: 99999999, padrao: null, tabela: 'empresa_parametros', rotulo: 'SAX PDV: integração do PIX com QR Code dinâmico', ajuda: 'Tipo de recebimento com a integração do banco que gera a cobrança PIX do SAX PDV: o QR Code muda a cada venda, já tem o valor e o próprio banco avisa o caixa quando o cliente paga (sem o operador conferir). A lista mostra os tipos com o PIX do Sicredi configurado ou com o convênio de cobrança ativo do Sicoob, do Inter ou do Itaú (Financeiro > Cadastros > Tipos de recebimento); a aplicação do cliente no portal do banco precisa ter a API Pix liberada. O valor entra na conta do tipo de recebimento. Em branco, o SAX PDV mostra o QR Code estático com a chave PIX da "Conta que recebe o PIX" (Financeiro > Contas movimento) e o operador confirma o recebimento, que fica no log. Sem chave nem integração, o PIX é recebido sem QR Code. Se o banco não responder, o PDV gera o QR estático da conta. (Só no SAX PDV.)' },
};

const PESAGEM_SISTEMA = {
	IP_BALACA_RODOVIARIA: { tipo: 'texto', formato: 'host', max: 100, rotulo: 'IP do computador da balança', ajuda: 'Endereço do computador em que o programa da balança está aberto (SAX Balança ou o Serviço Balança antigo), de onde a tela Pesagem (Balança) lê o peso a cada segundo. Use 127.0.0.1 quando a pesagem é feita no mesmo computador em que a balança está ligada; para pesar em outros computadores, informe o IP dele na rede (ex.: 192.168.0.20) e ligue no SAX Balança a opção "Outros computadores da rede também leem esta balança". Quem lê é o navegador de quem está pesando, então o endereço precisa ser alcançado por ele, não pela internet. Em branco, não há balança e toda pesagem é manual. Vale no SAX Web e no SAX desktop.' },
	PORTA_BALACA_RODOVIARIA: { tipo: 'numero', min: 0, max: 65535, rotulo: 'Porta do programa da balança', ajuda: 'Porta em que o programa da balança responde, a mesma mostrada na tela dele (no SAX Balança, "Porta para o SAX Web"; o padrão é 82). Com 0, não há balança e toda pesagem é manual. Vale no SAX Web e no SAX desktop.' },
	INFO_PESAGEM_MANUAL: { tipo: 'sn', rotulo: 'Mostrar se o peso foi manual ou da balança', ajuda: 'Com "Sim", o ticket da pesagem informa se cada peso foi lido da balança (automático) ou digitado (manual). Vale no SAX Web e no SAX desktop.' },
	MULTIPLAS_ENTRADAS: { tipo: 'sn', vazioSim: true, rotulo: 'Permitir nova entrada com outra em aberto', ajuda: 'Com "Não", o veículo que já tem uma pesagem em aberto (entrou e ainda não saiu) não pode ter outra entrada: é preciso finalizar ou excluir a primeira. Com "Sim", a mesma placa pode ter várias entradas em aberto. Vale no SAX Web e no SAX desktop.' },
	TARA_ENTRADA: { tipo: 'sn', rotulo: 'Finalizar na entrada com a tara informada', ajuda: 'Com "Sim", a pesagem de entrada que já leva a tara digitada é finalizada na hora: a tara vira o peso de saída e o peso líquido é calculado, sem a segunda pesagem. Vale no SAX Web e no SAX desktop.' },
	OBRIGATORIO_PLACA: { tipo: 'sn', rotulo: 'Placa obrigatória', ajuda: PESAGEM_OBRIGATORIO('a placa do veículo') },
	OBRIGATORIO_MOTORISTA: { tipo: 'sn', rotulo: 'Motorista obrigatório', ajuda: PESAGEM_OBRIGATORIO('o motorista') },
	OBRIGATORIO_PRODUTO: { tipo: 'sn', rotulo: 'Produto obrigatório', ajuda: PESAGEM_OBRIGATORIO('o produto') },
	OBRIGATORIO_CLIENTE: { tipo: 'sn', rotulo: 'Cliente obrigatório', ajuda: PESAGEM_OBRIGATORIO('o cliente') },
	REVISAO_VISIVAL: { tipo: 'sn', rotulo: 'Mostrar o campo Revisão', ajuda: PESAGEM_MOSTRAR('Revisão') },
	REVISAO_TEMPERATURA: { tipo: 'sn', rotulo: 'Mostrar o campo Temperatura', ajuda: PESAGEM_MOSTRAR('Temperatura') },
	REVISAO_TRACO: { tipo: 'sn', rotulo: 'Mostrar o campo Traço', ajuda: PESAGEM_MOSTRAR('Traço') },
	REVISAO_TRANSPORTADORA: { tipo: 'sn', rotulo: 'Mostrar o campo Transportadora', ajuda: PESAGEM_MOSTRAR('Transportadora') },
	TIKET_PESAGEM_GERA_RECEBIMENTO: { tipo: 'sn', rotulo: 'Valor do ticket gera conta a receber', ajuda: 'Com "Sim", a pesagem com valor do ticket gera um título no contas a receber do cliente, com o tipo de recebimento do parâmetro abaixo (sem ele, o título não é gerado). Vale no SAX Web e no SAX desktop.' },
	TIPO_RECEBIMENTO_TIKET_PESAGEM: { tipo: 'numero', min: 0, max: 999999999, rotulo: 'Tipo de recebimento do ticket (código)', ajuda: 'Código do tipo de recebimento (Financeiro > Cadastros > Tipos de recebimento) usado no título gerado pelo valor do ticket da pesagem. Com 0, o título não é gerado. Vale no SAX Web e no SAX desktop.' },
};
const ASSUNTOS = {
	colaboradores: { rotulo: 'Colaboradores e acesso', icone: 'fa-user-shield', sistema: COLABORADORES_SISTEMA },
	clientes:{ rotulo: 'Clientes', icone: 'fa-users', sistema: CLIENTES_SISTEMA, empresa: CLIENTES_EMPRESA },
	// CRM e BI > Reativação de clientes e filtros de compra de clientes (docs/clientes/reativacao.md; só do SAX Web, em empresa_parametros)
	crm_bi: {
		rotulo: 'CRM e BI: reativação de clientes', icone: 'fa-user-clock',
		sistema: { ATUALIZA_DATA_COMPRA_REDE_GRUPO: { ...CLIENTES_SISTEMA.ATUALIZA_DATA_COMPRA_REDE_GRUPO, ajuda: `${CLIENTES_SISTEMA.ATUALIZA_DATA_COMPRA_REDE_GRUPO.ajuda} Vale para a "Última compra (cadastro)", gravada pelo SAX desktop ao faturar. A Reativação de clientes e os campos "Última compra (notas)", "Dias sem comprar", "Quantidade de compras" e "Valor comprado" do SAX Web (filtro avançado e colunas de Clientes e das Alterações dinâmicas) usam as notas de cada cliente e não dependem deste parâmetro.` } },
		empresa: {
			reativacao_dias_risco: { tipo: 'numero', min: 1, max: 3650, padrao: 90, tabela: 'empresa_parametros', rotulo: 'Dias para cliente em risco', ajuda: 'Na Reativação de clientes (CRM e BI), o cliente que está sem comprar há mais que este número de dias deixa de ser "ativo" e passa a "em risco"; a lista "Clientes para reativar" começa a partir daqui. Conta pelas notas fiscais de saída não canceladas das empresas liberadas para o usuário. Precisa ser menor que os dias para cliente inativo; se não for, valem os padrões (90 e 180). (Só no SAX Web.)' },
			reativacao_dias_inativo: { tipo: 'numero', min: 2, max: 3650, padrao: 180, tabela: 'empresa_parametros', rotulo: 'Dias para cliente inativo', ajuda: 'Na Reativação de clientes (CRM e BI), o cliente sem comprar há mais que este número de dias é "inativo": entra no indicador de inativos, no valor que deixou de comprar e nos gráficos de inativos por vendedor, UF, rede/grupo e segmento. "Reativados" são os que voltaram a comprar depois de ficar mais que estes dias parados. Precisa ser maior que os dias para cliente em risco. (Só no SAX Web.)' },
		},
	},
	crm: { rotulo: 'CRM: estratégias, leads e oportunidades', icone: 'fa-bullseye', sistema: CRM_SISTEMA, empresa: CRM_EMPRESA },
	fornecedores: { rotulo: 'Fornecedores', icone: 'fa-truck-loading', sistema: FORNECEDORES_SISTEMA },
	produtos: { rotulo: 'Produtos', icone: 'fa-box', sistema: PRODUTOS_SISTEMA, empresa: PRODUTOS_EMPRESA },
	precos: { rotulo: 'Preços e margens', icone: 'fa-percentage', sistema: PRECOS_SISTEMA, empresa: PRECOS_EMPRESA },
	contas_pagar: { rotulo: 'Contas a pagar', icone: 'fa-file-invoice-dollar', sistema: PAGAR_SISTEMA, empresa: PAGAR_EMPRESA },
	contas_receber: { rotulo: 'Contas a receber', icone: 'fa-hand-holding-usd', sistema: RECEBER_SISTEMA, empresa: RECEBER_EMPRESA },
	comissoes: { rotulo: 'Comissões', icone: 'fa-hand-holding-heart', sistema: COMISSOES_SISTEMA, empresa: COMISSOES_EMPRESA },
	vendas: {
		rotulo: 'Vendas (orçamentos, OS e pedidos)', icone: 'fa-file-signature', empresa: VENDAS_EMPRESA,
		// Produto indexado: o preço de venda do item é o da tabela × o índice (services/precos/venda.js)
		sistema: { ...VENDAS_SISTEMA, INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda} Nos orçamentos, pedidos e ordens de serviço (SAX desktop, SAX Web e aplicativo), o preço de venda do produto indexado é o preço da tabela multiplicado pelo índice, e o preço mínimo também (no SAX Web o índice 0 não zera o preço: vale o da tabela).` } },
	},
	venda_rapida: { rotulo: 'Vendas: Venda rápida e SAX PDV', icone: 'fa-cash-register', sistema: VENDA_RAPIDA_SISTEMA, empresa: VENDA_RAPIDA_EMPRESA },
	pesagem: { rotulo: 'Vendas: pesagem (balança)', icone: 'fa-weight', sistema: PESAGEM_SISTEMA },
	contratos: { rotulo: 'Contratos de venda', icone: 'fa-file-contract', sistema: CONTRATOS_SISTEMA, empresa: CONTRATOS_EMPRESA },
	fiscal: { rotulo: 'Fiscal: cálculo de impostos', icone: 'fa-calculator', sistema: FISCAL_SISTEMA },
	faturamentos: { rotulo: 'Faturamentos', icone: 'fa-file-invoice', sistema: FATURAMENTOS_SISTEMA, empresa: FATURAMENTOS_EMPRESA },
	etiquetas: { rotulo: 'Etiquetas (pedidos, faturamentos e caixas)', icone: 'fa-tags', sistema: ETIQUETAS_SISTEMA, empresa: ETIQUETAS_EMPRESA },
	separacao: { rotulo: 'Separação e conferência de pedidos', icone: 'fa-dolly-flatbed', sistema: SEPARACAO_SISTEMA, empresa: SEPARACAO_EMPRESA },
	vendas_compras: { rotulo: 'Orçamentos de venda e de compra', icone: 'fa-file-alt', sistema: VENDAS_COMPRAS_SISTEMA, empresa: VENDAS_COMPRAS_EMPRESA },
	compras: { rotulo: 'Compras', icone: 'fa-shopping-cart', sistema: COMPRAS_SISTEMA, empresa: COMPRAS_EMPRESA },
	cotacoes: { rotulo: 'Cotações de compra', icone: 'fa-balance-scale', sistema: COTACOES_SISTEMA, empresa: COTACOES_EMPRESA },
	solicitacoes_compra: { rotulo: 'Solicitações de compra', icone: 'fa-clipboard-list', sistema: SOLICITACOES_SISTEMA, empresa: SOLICITACOES_EMPRESA },
	financeiro: { rotulo: 'Financeiro: plano financeiro e tipos de recebimento', icone: 'fa-coins', sistema: FINANCEIRO_SISTEMA, empresa: FINANCEIRO_EMPRESA },
	cobrancas: { rotulo: 'Financeiro: cobranças', icone: 'fa-envelope-open-text', sistema: COBRANCAS_SISTEMA, empresa: COBRANCAS_EMPRESA },
	caixa: { rotulo: 'Financeiro: caixa/balcão', icone: 'fa-cash-register', sistema: CAIXA_SISTEMA },
	cheques: { rotulo: 'Financeiro: cheques recebidos', icone: 'fa-money-check', sistema: CHEQUES_SISTEMA, empresa: CHEQUES_EMPRESA },
	dre: { rotulo: 'Financeiro: DRE Gerencial', icone: 'fa-chart-line', sistema: DRE_SISTEMA, empresa: DRE_EMPRESA },
	fluxo_caixa: { rotulo: 'Financeiro: fluxo de caixa', icone: 'fa-water', sistema: FLUXO_CAIXA_SISTEMA },
	cenarios: { rotulo: 'Financeiro: cenários e teto de gastos', icone: 'fa-chart-area', sistema: CENARIOS_SISTEMA },
	ferias: { rotulo: 'Financeiro: controle de férias', icone: 'fa-umbrella-beach', sistema: FERIAS_SISTEMA },
	relatorio_recebimentos: { rotulo: 'Financeiro: relatório de recebimentos', icone: 'fa-file-invoice-dollar', sistema: REL_RECEBIMENTOS_SISTEMA },
	relatorio_pagamentos: { rotulo: 'Financeiro: relatório de pagamentos', icone: 'fa-file-invoice', sistema: REL_PAGAMENTOS_SISTEMA },
	conciliacao: { rotulo: 'Financeiro: conciliação bancária', icone: 'fa-university', sistema: CONCILIACAO_SISTEMA, empresa: CONCILIACAO_EMPRESA },
	contabil: { rotulo: 'Contábil: plano contábil', icone: 'fa-sitemap', sistema: CONTABIL_SISTEMA },
	contabil_lancamentos: { rotulo: 'Contábil: lotes, razão e diário', icone: 'fa-book', sistema: CONTABIL_LANCAMENTOS_SISTEMA },
	inventarios: { rotulo: 'Contábil: inventários', icone: 'fa-clipboard-list', sistema: INVENTARIOS_SISTEMA, empresa: INVENTARIOS_EMPRESA },
	contabil_inadimplencia: { rotulo: 'Contábil: taxa de inadimplência', icone: 'fa-percent', empresa: CONTABIL_INADIMPLENCIA_EMPRESA },
	sped_fiscal: { rotulo: 'Contábil: SPED Fiscal', icone: 'fa-file-code', empresa: SPED_FISCAL_EMPRESA },
	auxiliares: {
		rotulo: 'Transações, grades e tipos de pedido', icone: 'fa-cogs',
		// Transações (VENDAS/TRANSACOES.pas e CADTRANSACOES.pas do desktop; Cadastros > Transações do SAX Web)
		sistema: { ...AUX_SISTEMA, EXIBIR_NOME_FILIAL: { ...AUX_SISTEMA.EXIBIR_NOME_FILIAL, ajuda: `${AUX_SISTEMA.EXIBIR_NOME_FILIAL.ajuda} Na consulta de transações (SAX desktop e SAX Web: filtro "Empresa", coluna Empresa da grid, prévia, exportação e filtro avançado), as empresas aparecem com este nome; em branco, o nome reduzido.` } },
		empresa: {
			REGIME_TRIBUT: { ...PRECOS_EMPRESA.REGIME_TRIBUT, ajuda: `${PRECOS_EMPRESA.REGIME_TRIBUT.ajuda} No cadastro de transações do desktop, ao escolher o recálculo automático do custo médio "apenas com adições", o "subtrair ICMS" só vem marcado no regime Normal. (Só no SAX desktop: o cadastro de transações do SAX Web não edita o custo médio.)` },
		},
	},
	ppcp: {
		rotulo: 'PPCP (produção)', icone: 'fa-industry',
		// Lidos também pelo ajuste de empenho (PPCP > Ajuste de empenho; desktop PCP/AjustesEmpenho.pas)
		sistema: { ...PPCP_SISTEMA, INDICE: { ...PRECOS_SISTEMA.INDICE, ajuda: `${PRECOS_SISTEMA.INDICE.ajuda} No ajuste de empenho (SAX desktop e SAX Web), o custo do componente incluído ou trocado é o custo médio vezes o índice quando o produto é indexado.` } },
		empresa: {
			DECIMAL_PROD_QTDE: { ...PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE, ajuda: `${PRODUTOS_EMPRESA.DECIMAL_PROD_QTDE.ajuda} No ajuste de empenho (SAX desktop e SAX Web), as quantidades prevista, utilizada e perdida dos componentes e a quantidade das perdas aparecem com estas casas; no SAX Web as quantidades digitadas aceitam no máximo estas casas (vale a empresa da ordem de produção).` },
			SISTEMA: { ...SISTEMA_EMPRESA, ajuda: `${SISTEMA_EMPRESA.ajuda} No ajuste de empenho do SAX desktop, com "Oficina" as colunas ocultas de códigos do produto passam a se chamar "Núm. do fabr." e "Núm. original" (só no SAX desktop: o SAX Web não mostra essas colunas).` },
		},
	},
	ppcp_apontamento: { rotulo: 'PPCP: operações e apontamentos', icone: 'fa-stopwatch', sistema: PPCP_APONTAMENTO_SISTEMA },
	// PPCP > Retrabalhos (docs/retrabalhos/decisoes.md; só do SAX Web, em empresa_parametros)
	retrabalhos: {
		rotulo: 'PPCP: retrabalhos', icone: 'fa-redo',
		empresa: {
			retrabalho_custo_hora: { tipo: 'moeda', min: 0, max: 99999.99, padrao: 0, tabela: 'empresa_parametros', rotulo: 'Custo da hora de retrabalho (R$)', ajuda: 'Valor de uma hora de mão de obra usado nos custos dos retrabalhos (PPCP > Retrabalhos): as horas apontadas na OP de retrabalho são multiplicadas por este valor e somadas ao material do empenho da OP e aos outros custos digitados (frete, viagem). Vale a empresa do retrabalho (a do pedido ou da OP). Com zero, o retrabalho mostra as horas sem custo de mão de obra. Mudar o valor muda o custo de todos os retrabalhos da empresa, inclusive os antigos (o custo é calculado na hora). (Só no SAX Web e no aplicativo.)' },
			retrabalho_termo_texto: { tipo: 'texto', max: 2000, padrao: '', tabela: 'empresa_parametros', rotulo: 'Termo de entrega: texto da declaração', ajuda: 'Texto de recebimento impresso no termo de entrega do retrabalho (PPCP > Retrabalhos > Mais ações > Termo de entrega), acima dos campos de assinatura. Pode usar {responsavel}, {empresa}, {retrabalho}, {obra} (número do pedido), {cliente}, {produto}, {data_entrega} e {descricao}. Em branco, vale o texto padrão: "Declaro que recebi o item refeito descrito neste termo, referente ao retrabalho nº {retrabalho} do pedido {obra}, em perfeito estado e conforme o combinado, na data e hora indicadas." Vale a empresa do retrabalho. (Só no SAX Web.)' },
			retrabalho_termo_mensagem: { tipo: 'texto', max: 2000, padrao: '', tabela: 'empresa_parametros', rotulo: 'Termo de entrega: mensagem do WhatsApp', ajuda: 'Mensagem enviada pelo XKEYchat (ou aberta no WhatsApp Web) ao responsável na obra junto com o termo de entrega em PDF. Termine pedindo a resposta: SIM confirma o recebimento e passa o retrabalho para Resolvido; NÃO ou qualquer outra resposta deixa o termo "Com problema" e avisa no sino. Pode usar {responsavel}, {empresa}, {retrabalho}, {obra}, {cliente}, {produto}, {data_entrega} e {descricao}. Em branco, vale a mensagem padrão, que já pede "Responda SIM para confirmar o recebimento ou NÃO se houver algum problema". Vale a empresa do retrabalho. (Só no SAX Web.)' },
		},
	},
	// Contábil e Escrita > Créditos de CBS/IBS (docs/fiscal/creditos_cbs_ibs.md; só do SAX Web, em empresa_parametros)
	creditos_ibscbs: {
		rotulo: 'Contábil: créditos de CBS/IBS', icone: 'fa-percentage',
		empresa: {
			credito_ibscbs_exigir_extincao: { tipo: 'sn', padrao: 'S', tabela: 'empresa_parametros', rotulo: 'Crédito só depois do pagamento do tributo pelo fornecedor', ajuda: 'Define como a tela Créditos de CBS/IBS mostra o crédito que a Receita (CBS) ou o Comitê Gestor (IBS) informa como "a apropriar". Ligado: a nota fica em "Aguardando o fornecedor" até o tributo da compra ser pago, porque a lei condiciona o crédito a esse pagamento. Desligado: a nota aparece só como "A apropriar", sem cobrança do fornecedor; use apenas se houver ato oficial que dispense a condição e com orientação do contador. O parâmetro muda o aviso na tela, e não o valor que o fisco aceita. Vale a empresa da nota. (Só no SAX Web.)' },
		},
	},
	estoque: { rotulo: 'Estoque', icone: 'fa-boxes', empresa: ESTOQUE_EMPRESA },
	setores_estoque: { rotulo: 'Estoque: setores', icone: 'fa-warehouse', sistema: SETORES_SISTEMA },
	lotes_series: { rotulo: 'Estoque: lotes e séries', icone: 'fa-layer-group', sistema: LOTES_SISTEMA, empresa: LOTES_EMPRESA },
	acertos_estoque: { rotulo: 'Estoque: acertos de estoque', icone: 'fa-balance-scale-right', sistema: ACERTOS_SISTEMA, empresa: ACERTOS_EMPRESA },
	acertos_mpt: { rotulo: 'Estoque: acertos MPT (mercadoria em poder de terceiros)', icone: 'fa-people-carry', sistema: ACERTOS_MPT_SISTEMA, empresa: ACERTOS_MPT_EMPRESA },
	balancos: { rotulo: 'Estoque: balanços', icone: 'fa-clipboard-list', sistema: BALANCOS_SISTEMA, empresa: BALANCOS_EMPRESA },
	transferencias_setores: { rotulo: 'Estoque: transferências entre setores', icone: 'fa-exchange-alt', sistema: TRANSFERENCIAS_SISTEMA, empresa: TRANSFERENCIAS_EMPRESA },
	requisicoes: { rotulo: 'Estoque: requisições', icone: 'fa-dolly', sistema: REQUISICOES_SISTEMA, empresa: REQUISICOES_EMPRESA },
	corretor_estoque: { rotulo: 'Estoque: corretor de estoque', icone: 'fa-tools', sistema: CORRETOR_SISTEMA, empresa: CORRETOR_EMPRESA },
	lote_montagem: { rotulo: 'Estoque: lote de montagem', icone: 'fa-cubes', sistema: LOTE_MONTAGEM_SISTEMA, empresa: LOTE_MONTAGEM_EMPRESA },
	conferencia_recebimento: { rotulo: 'Compras: conferência do recebimento', icone: 'fa-clipboard-check', sistema: CONFERENCIA_SISTEMA, empresa: CONFERENCIA_EMPRESA },
	avaliacao_fornecedores: { rotulo: 'Compras: avaliação de fornecedores', icone: 'fa-star-half-alt', sistema: AVALIACAO_SISTEMA },
	produtos_pendentes: { rotulo: 'Vendas: relatório de produtos pendentes', icone: 'fa-hourglass-half', sistema: PENDENTES_SISTEMA, empresa: PENDENTES_EMPRESA },
	produtos_sem_movimento: { rotulo: 'Vendas: relatório de produtos sem movimentação', icone: 'fa-archive', sistema: SEM_MOVIMENTO_SISTEMA, empresa: SEM_MOVIMENTO_EMPRESA },
	planilha_estoque: { rotulo: 'Estoque: planilha do estoque geral', icone: 'fa-table', sistema: PLANILHA_SISTEMA, empresa: PLANILHA_EMPRESA },
	necessidade_compra: { rotulo: 'Compras: necessidade de compra', icone: 'fa-cart-arrow-down', sistema: NECESSIDADE_SISTEMA, empresa: NECESSIDADE_EMPRESA },
	imobiliaria: { rotulo: 'Imobiliária', icone: 'fa-building', sistema: IMOBILIARIA_SISTEMA },
	projetos: { rotulo: 'Projetos (obras)', icone: 'fa-hard-hat', sistema: PROJETOS_SISTEMA },
	veiculos: { rotulo: 'Veículos e ordens de serviço de veículos', icone: 'fa-car', sistema: VEICULOS_SISTEMA, empresa: VEICULOS_EMPRESA },
	// Integração Magento 2 (desktop _Shared/integracoes/magento2/uIntegracaoMagento2.pas): não tem ZCAD_EMPR* próprio (a
	// configuração por empresa fica na tela da integração, tabela integracao_magento2); lê estes do sistema
	magento2: {
		rotulo: 'Integração Magento 2 (loja virtual)', icone: 'fa-store',
		sistema: {
			DEFINICAO_KILO_GRAMA: { ...PRODUTOS_SISTEMA.DEFINICAO_KILO_GRAMA, ajuda: `${PRODUTOS_SISTEMA.DEFINICAO_KILO_GRAMA.ajuda} Na integração Magento 2, com "Gramas (g)" o peso é dividido por 1.000 (a loja trabalha em quilos) no peso bruto do pedido importado da loja e no peso do produto enviado à loja pelo SAX Web; com "Não definida", o SAX Web usa o fator de peso da tela da integração (como o SAX desktop sempre faz).` },
			GRAVAR_FOTO: { ...PRODUTOS_SISTEMA.GRAVAR_FOTO, ajuda: `${PRODUTOS_SISTEMA.GRAVAR_FOTO.ajuda} Na integração Magento 2, é daqui que vêm as fotos enviadas à loja (do banco de dados ou da pasta de fotos); o SAX Web envia só as fotos novas ou alteradas e tira da loja as que saíram do cadastro.` },
			FOTOS: { ...PRODUTOS_SISTEMA.FOTOS, ajuda: `${PRODUTOS_SISTEMA.FOTOS.ajuda} A integração Magento 2 lê as fotos desta pasta quando elas são gravadas como arquivo.` },
		},
	},
	pedidos_produto: { rotulo: 'Vendas: relatório de pedidos por produto', icone: 'fa-boxes', sistema: PEDIDOS_PRODUTO_SISTEMA, empresa: PEDIDOS_PRODUTO_EMPRESA },
	vendas_custos_lucros: { rotulo: 'Vendas: relatório de vendas, custos e lucros', icone: 'fa-balance-scale', sistema: VCL_SISTEMA, empresa: VCL_EMPRESA },
	ranqueamento_vendas: { rotulo: 'Vendas: ranqueamento de vendas', icone: 'fa-trophy', sistema: RANQUE_SISTEMA },
	aparencia: { rotulo: 'Aparência do SAX Web', icone: 'fa-text-height', sistema: APARENCIA_SISTEMA },
};

/** Todos os parâmetros de um nível ('sistema' | 'empresa'), de todos os assuntos. */
function todos(nivel) {
	return Object.assign({}, ...Object.values(ASSUNTOS).map((a) => a[nivel] || {}));
}

module.exports = { ASSUNTOS, todos, TAMANHOS_FONTE, UFS_BRASIL, problemasDeComissao };
