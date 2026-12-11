// Gera migrations/0006_catalogo_e_paginas.sql: o catálogo inicial de serviços da oficina,
// com perguntas e o conteúdo da página de cada serviço no site.
// Rodar: node gen/catalogo.mjs > migrations/0006_catalogo_e_paginas.sql
// Depois da migração, o catálogo é editado no painel (Serviços); este arquivo é só a carga inicial.
// PREÇOS "a partir de" SÃO SUGESTÕES de mercado: o dono revisa no painel antes de divulgar.

const PUBLISHED = 1796947200000; // 2026-12-11

const fotos = (help = "Ajuda a gente a orçar mais rápido.") => q("fotos", "images", "Fotos da bike ou do problema", { help, max_files: 4 });
const obs = (label = "Quer contar mais alguma coisa?", help = "") => q("obs", "long_text", label, { help });
function q(id, type, label, o = {}) {
  const config = {};
  if (o.choices) config.choices = o.choices;
  if (type === "images") config.max_files = o.max_files ?? 4;
  return { id: `q-${id}`, type, label, help: o.help ?? "", required: !!o.required, config, ...(o.show_if && { show_if: { question_id: `q-${o.show_if[0]}`, equals: o.show_if[1] } }) };
}
const FREIO = ["V-brake (sapata)", "Disco mecânico (cabo)", "Disco hidráulico", "Não sei"];
const ARO = ["12", "16", "20", "24", "26", "27,5", "29", "700c (speed)", "Não sei"];
const AMBOS = ["Dianteiro", "Traseiro", "Os dois"];

/** [slug, nome, descrição, preço em reais | null, agenda, perguntas, página] */
const S = [];
const none = { mode: "none" };
const add = (slug, name, description, price, sched, questions, page) => S.push({ slug, name, description, price, sched, questions, page });

// ---------------- Revisões
add("revisao-basica", "Revisão básica",
  "Limpeza da transmissão, regulagem de freios e câmbio, lubrificação e calibragem.", 120, none,
  [q("uso", "single_choice", "Como você usa a bike?", { choices: ["Passeio e cidade", "Treino na rua", "Trilha", "Trabalho e entregas"] }),
   q("ultima", "dropdown", "Quando foi a última revisão?", { choices: ["Menos de 6 meses", "6 meses a 1 ano", "Mais de 1 ano", "Nunca fiz"] }),
   q("problema", "long_text", "Algum barulho ou problema específico?", { help: "Freio fraco, marcha pulando, rangido…" }), fotos()],
  { category: "revisao", photo: "transmissao", featured: true, turnaround: "Pronta no mesmo dia",
    headline: "Revisão básica para manter a bike rodando redondo",
    intro: "A manutenção do dia a dia: deixa freios e marchas no ponto e a transmissão limpa e lubrificada.\n\nIdeal a cada 3 a 6 meses para quem pedala na cidade, ou antes de um passeio mais longo.",
    includes: ["Limpeza e lubrificação da corrente", "Regulagem de freios", "Regulagem do câmbio dianteiro e traseiro", "Calibragem dos pneus", "Aperto e checagem de parafusos", "Checagem de folgas (direção, cubos e movimento central)"],
    faq: [["A revisão básica inclui lavagem?", "Não. Ela limpa a transmissão; a lavagem completa da bike é um serviço à parte."], ["E se precisar trocar alguma peça?", "Mandamos o orçamento antes. Nenhuma peça é trocada sem o seu ok."]] });

add("revisao-geral", "Revisão geral (desmontagem completa)",
  "A bike desmontada peça por peça: limpeza profunda, lubrificação, rolamentos e regulagem completa.", 350, none,
  [q("tipo", "single_choice", "Tipo de bike", { required: true, choices: ["Speed", "MTB", "Gravel", "Urbana", "Elétrica"] }),
   q("susp", "single_choice", "A bike tem suspensão?", { choices: ["Não", "Só na frente", "Frente e traseira"] }),
   q("problema", "long_text", "O que você tem notado?", { help: "Barulhos, folgas, peças gastas…" }), fotos()],
  { category: "revisao", photo: "oficina", featured: false, turnaround: "2 a 4 dias úteis",
    headline: "Revisão geral: a bike desmontada e montada de novo",
    intro: "O serviço mais completo da oficina. Desmontamos a bike, limpamos cada componente, engraxamos rolamentos e montamos tudo com torque correto.\n\nRecomendado uma vez por ano para quem pedala bastante ou depois de muito tempo parada.",
    includes: ["Desmontagem completa da bike", "Limpeza profunda de quadro e componentes", "Limpeza e lubrificação de rolamentos (direção, cubos, movimento central)", "Troca de cabos e conduítes, se necessário", "Regulagem completa de freios e câmbio", "Centragem básica das rodas", "Montagem com torquímetro", "Teste de rodagem"],
    faq: [["Qual a diferença para a revisão completa?", "Na revisão geral a bike é totalmente desmontada, incluindo rolamentos. A revisão completa limpa e regula sem desmontar tudo."]] });

// ---------------- Freios
add("regulagem-de-freios", "Regulagem de freios",
  "Ajuste de pastilhas ou sapatas, cabos e alavancas para frear firme e sem ruído.", 35, none,
  [q("freio", "single_choice", "Qual o tipo de freio?", { required: true, choices: FREIO }),
   q("quais", "single_choice", "Quais freios?", { required: true, choices: AMBOS }),
   q("sintoma", "multiple_choice", "O que está acontecendo?", { choices: ["Freio fraco", "Barulho ou chiado", "Alavanca indo até o guidão", "Roda raspando", "Pastilha ou sapata gasta"] }), fotos()],
  { category: "freios", photo: "freios", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Regulagem de freios: segurança em primeiro lugar",
    intro: "Freio bom é o que para a bike sem susto. Ajustamos a posição das pastilhas ou sapatas, a tensão dos cabos e o curso das alavancas.",
    includes: ["Ajuste de pastilhas ou sapatas", "Alinhamento da pinça com o disco", "Regulagem da tensão do cabo", "Ajuste do curso das alavancas", "Teste de frenagem"],
    faq: [["Meu freio hidráulico está com a alavanca mole. Regulagem resolve?", "Normalmente não: alavanca mole no hidráulico é ar no sistema. Nesse caso o serviço certo é a sangria."]] });

add("sangria-de-freio-hidraulico", "Sangria de freio hidráulico",
  "Troca do fluido e retirada do ar do sistema para a alavanca voltar firme.", 90, none,
  [q("quais", "single_choice", "Quais freios?", { required: true, choices: AMBOS }),
   q("fluido", "single_choice", "Sabe qual fluido o seu freio usa?", { help: "Costuma estar escrito na alavanca ou na tampa do reservatório.", choices: ["Óleo mineral", "DOT", "Não sei"] }),
   q("marca", "short_text", "Marca e modelo do freio, se souber", { help: "Ex.: Shimano MT200, SRAM Level." })],
  { category: "freios", photo: "freios", featured: true, turnaround: "Pronta no mesmo dia",
    headline: "Sangria de freio hidráulico",
    intro: "Quando a alavanca fica mole ou vai até o guidão, é ar ou fluido velho no sistema. Fazemos a sangria com o kit e o fluido certos para o seu freio.",
    includes: ["Troca completa do fluido", "Retirada do ar do sistema", "Limpeza de pinça e pistões", "Ajuste do ponto da alavanca", "Teste de frenagem"],
    faq: [["De quanto em quanto tempo fazer a sangria?", "Uma vez por ano para quem pedala com frequência, ou sempre que a alavanca perder firmeza."], ["O valor é por freio?", "Sim, o valor inicial é por freio. Os dois saem no mesmo atendimento."]] });

add("troca-de-pastilhas-ou-sapatas", "Troca de pastilhas ou sapatas",
  "Troca das pastilhas de disco ou das sapatas de V-brake, com ajuste e assentamento.", 30, none,
  [q("freio", "single_choice", "Qual o tipo de freio?", { required: true, choices: FREIO }),
   q("quais", "single_choice", "Trocar em quais freios?", { required: true, choices: AMBOS }),
   q("peca", "single_choice", "Você já tem as peças?", { choices: ["Não, quero que a oficina forneça", "Sim, vou levar as minhas"] })],
  { category: "freios", photo: "freios", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Troca de pastilhas ou sapatas",
    intro: "Pastilha gasta perde força e pode riscar o disco. Trocamos, limpamos o disco e fazemos o assentamento para frear bem desde a primeira saída.",
    includes: ["Troca das pastilhas ou sapatas", "Limpeza do disco ou do aro", "Alinhamento e regulagem", "Assentamento das pastilhas"],
    faq: [["O valor inclui as peças?", "Não. O valor é da mão de obra; as peças entram no orçamento, ou você pode levar as suas."]] });

add("troca-de-cabos-e-conduites", "Troca de cabos e conduítes",
  "Cabos novos de freio e câmbio para trocas de marcha leves e freio responsivo.", 40, none,
  [q("quais", "multiple_choice", "Quais cabos trocar?", { required: true, choices: ["Freio dianteiro", "Freio traseiro", "Câmbio dianteiro", "Câmbio traseiro", "Todos", "Não sei, quero avaliação"] }),
   q("interno", "single_choice", "Os cabos passam por dentro do quadro?", { choices: ["Sim", "Não", "Não sei"] })],
  { category: "freios", photo: "oficina", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Troca de cabos e conduítes",
    intro: "Cabo velho enferruja e trava: a marcha demora a entrar e o freio fica duro. Com cabos e conduítes novos a bike volta a responder na hora.",
    includes: ["Remoção dos cabos antigos", "Corte e montagem dos conduítes", "Cabos novos com terminais", "Regulagem de freios e câmbio"],
    faq: [["Passagem interna custa mais?", "Pode custar, porque leva mais tempo. Informe no pedido e confirmamos no orçamento."]] });

// ---------------- Câmbio e transmissão
add("regulagem-de-cambio", "Regulagem de câmbio",
  "Ajuste fino do câmbio dianteiro e traseiro para as marchas entrarem certinho.", 35, none,
  [q("sintoma", "multiple_choice", "O que está acontecendo?", { required: true, choices: ["Marcha pulando", "Barulho na corrente", "Marcha não entra", "Corrente caindo", "Outro"] }),
   q("marchas", "dropdown", "Quantas marchas atrás?", { choices: ["Sem marchas", "6 ou 7", "8", "9", "10", "11", "12", "Não sei"] }), fotos()],
  { category: "transmissao", photo: "transmissao", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Regulagem de câmbio",
    intro: "Marcha pulando ou fazendo barulho quase sempre se resolve com uma boa regulagem: limites, tensão do cabo e alinhamento.",
    includes: ["Ajuste dos limites do câmbio", "Regulagem da tensão do cabo", "Checagem do alinhamento da gancheira", "Lubrificação da corrente", "Teste em todas as marchas"],
    faq: [["E se a gancheira estiver torta?", "Alinhamos na hora com a ferramenta própria. Se estiver quebrada, avisamos no orçamento."]] });

add("troca-de-corrente", "Troca de corrente",
  "Medição de desgaste e troca da corrente, com ajuste de tamanho e regulagem.", 30, none,
  [q("marchas", "dropdown", "Quantas marchas atrás?", { required: true, choices: ["Sem marchas", "6 ou 7", "8", "9", "10", "11", "12", "Não sei"] }),
   q("peca", "single_choice", "Você já tem a corrente?", { choices: ["Não, quero que a oficina forneça", "Sim, vou levar a minha"] })],
  { category: "transmissao", photo: "corrente", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Troca de corrente",
    intro: "Corrente esticada gasta o cassete e as coroas. Medimos o desgaste e, se precisar, trocamos pela corrente certa para o seu número de marchas.",
    includes: ["Medição do desgaste com calibre", "Corrente cortada no tamanho certo", "Emenda com pino ou elo rápido", "Lubrificação", "Regulagem do câmbio"],
    faq: [["Preciso trocar o cassete junto?", "Só se ele estiver gasto. Com a corrente nova a gente testa e, se pular, avisamos antes de trocar."]] });

add("troca-de-cassete-e-coroas", "Troca de cassete, catraca e coroas",
  "Troca das engrenagens gastas da transmissão, com corrente e regulagem.", 60, none,
  [q("pecas", "multiple_choice", "O que você quer trocar?", { required: true, choices: ["Cassete ou catraca", "Coroas (pedivela)", "Corrente", "Não sei, quero avaliação"] }),
   q("marchas", "dropdown", "Quantas marchas atrás?", { choices: ["6 ou 7", "8", "9", "10", "11", "12", "Não sei"] }), fotos()],
  { category: "transmissao", photo: "transmissao", featured: false, turnaround: "1 dia útil",
    headline: "Troca de cassete, catraca e coroas",
    intro: "Quando a corrente pula mesmo com o câmbio regulado, os dentes provavelmente estão gastos. Trocamos o conjunto e deixamos a transmissão como nova.",
    includes: ["Avaliação do desgaste", "Troca do cassete ou da catraca", "Troca das coroas", "Corrente nova, se necessário", "Regulagem completa do câmbio"],
    faq: [] });

add("upgrade-de-transmissao", "Upgrade de transmissão",
  "Troca do grupo de câmbio (ex.: de 8 para 12 marchas, ou conversão para 1x).", null, none,
  [q("atual", "short_text", "Transmissão atual", { help: "Ex.: Shimano Altus 3x8." }),
   q("desejada", "short_text", "O que você quer instalar?", { help: "Ex.: 1x12 Deore. Deixe em branco se quiser sugestão." }),
   q("pecas", "single_choice", "As peças", { choices: ["Quero orçamento com peças", "Já tenho as peças"] }), obs()],
  { category: "transmissao", photo: "transmissao", featured: false, turnaround: "2 a 5 dias úteis",
    headline: "Upgrade de transmissão",
    intro: "Mais marchas, trocas mais leves ou a simplicidade do 1x. Avaliamos a compatibilidade com o seu quadro e rodas e montamos o grupo novo.",
    includes: ["Análise de compatibilidade", "Orçamento de peças", "Instalação de câmbio, trocadores, cassete, corrente e pedivela", "Cabos novos", "Regulagem e teste"],
    faq: [["Preciso trocar a roda traseira?", "Depende do cubo. Avaliamos antes e avisamos no orçamento."]] });

add("alinhamento-de-gancheira", "Alinhamento de gancheira",
  "Alinha a peça que segura o câmbio traseiro depois de queda ou batida.", 40, none,
  [q("queda", "single_choice", "A bike caiu ou bateu do lado do câmbio?", { choices: ["Sim", "Não", "Não sei"] }), fotos()],
  { category: "transmissao", photo: "transmissao", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Alinhamento de gancheira",
    intro: "Uma queda leve já entorta a gancheira, e aí nenhuma regulagem acerta as marchas. Alinhamos com a ferramenta de medição e regulamos o câmbio.",
    includes: ["Medição e alinhamento da gancheira", "Regulagem do câmbio traseiro", "Teste em todas as marchas"],
    faq: [["E se a gancheira quebrar?", "Gancheira é peça de reposição específica de cada quadro. Ajudamos a achar o modelo certo."]] });

// ---------------- Rodas e pneus
add("conserto-de-furo", "Conserto de pneu furado",
  "Remendo ou troca da câmara, com checagem do pneu para não furar de novo.", 20, none,
  [q("aro", "dropdown", "Aro", { required: true, help: "Está escrito na lateral do pneu.", choices: ARO }),
   q("qual", "single_choice", "Qual roda?", { required: true, choices: AMBOS }),
   q("tubeless", "single_choice", "O pneu é tubeless (sem câmara)?", { choices: ["Não", "Sim", "Não sei"] })],
  { category: "rodas", photo: "rodas", featured: false, turnaround: "Na hora",
    headline: "Conserto de pneu furado",
    intro: "Remendamos a câmara ou trocamos por uma nova e procuramos o que causou o furo: espinho, caco ou fita de aro gasta.",
    includes: ["Localização do furo", "Remendo ou troca da câmara", "Inspeção do pneu e da fita de aro", "Calibragem"],
    faq: [["Vale remendar ou trocar a câmara?", "Furo pequeno remendado dura bem. Se a câmara tiver vários remendos ou o furo for perto da válvula, recomendamos trocar."]] });

add("troca-de-pneu", "Troca de pneu ou câmara",
  "Troca de pneu, câmara ou dos dois, com calibragem certa para o seu uso.", 40, none, null,
  { category: "rodas", photo: "rodas", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Troca de pneu ou câmara",
    intro: "Pneu careca ou ressecado fura mais e escorrega. Trocamos e ajudamos a escolher o pneu certo para cidade, estrada ou trilha.",
    includes: ["Troca do pneu e/ou da câmara", "Fita de aro nova, se necessário", "Calibragem pelo seu peso e uso", "Checagem de raios e aro"],
    faq: [["Posso levar o pneu que comprei?", "Pode. O valor inicial é da mão de obra."]] });

add("conversao-tubeless", "Conversão para tubeless",
  "Fita, válvulas e selante para rodar sem câmara: menos furos e mais aderência.", 90, none,
  [q("aro", "dropdown", "Aro", { required: true, choices: ARO }),
   q("rodas", "single_choice", "Quais rodas?", { required: true, choices: AMBOS }),
   q("pronto", "single_choice", "Roda e pneu são tubeless ready?", { help: "Costuma estar escrito no aro e no pneu (TLR ou Tubeless Ready).", choices: ["Sim", "Não", "Não sei"] })],
  { category: "rodas", photo: "rodas", featured: false, turnaround: "1 dia útil",
    headline: "Conversão para tubeless",
    intro: "Sem câmara, o selante fecha furos pequenos sozinho e dá para rodar com menos pressão, com mais aderência e conforto.",
    includes: ["Fita de aro tubeless", "Válvulas tubeless", "Selante", "Assentamento do pneu", "Checagem de vazamento"],
    faq: [["De quanto em quanto tempo repor o selante?", "A cada 3 a 6 meses, porque ele seca. Fazemos a reposição rapidinho."]] });

add("centragem-de-roda", "Centragem de roda",
  "Roda empenada de volta ao alinhamento, com tensão dos raios equilibrada.", 40, none,
  [q("qual", "single_choice", "Qual roda?", { required: true, choices: AMBOS }),
   q("aro", "dropdown", "Aro", { choices: ARO }),
   q("raio", "single_choice", "Tem raio quebrado?", { choices: ["Não", "Sim", "Não sei"] })],
  { category: "rodas", photo: "rodas", featured: true, turnaround: "Pronta no mesmo dia",
    headline: "Centragem de roda",
    intro: "Roda empenada raspa no freio e cansa o aro. Centramos no centralizador, lateral e radialmente, e equilibramos a tensão dos raios.",
    includes: ["Centragem lateral (empeno)", "Centragem radial (ovalização)", "Equilíbrio da tensão dos raios", "Checagem do aro"],
    faq: [["Toda roda tem conserto?", "Quase sempre. Se o aro estiver rachado ou muito amassado, avisamos e orçamos um aro novo."]] });

add("troca-de-raios", "Troca de raios",
  "Troca de raios quebrados com centragem da roda.", 30, none,
  [q("qual", "single_choice", "Qual roda?", { required: true, choices: AMBOS }),
   q("quantos", "number", "Quantos raios quebrados?", { help: "Se não souber, deixe em branco." })],
  { category: "rodas", photo: "rodas", featured: false, turnaround: "1 dia útil",
    headline: "Troca de raios",
    intro: "Raio quebrado desequilibra a roda inteira. Trocamos pelo raio do tamanho certo e centramos a roda de novo.",
    includes: ["Medição do raio", "Troca dos raios quebrados", "Centragem da roda", "Equilíbrio de tensão"],
    faq: [] });

add("montagem-de-roda", "Montagem de roda (raiação)",
  "Montagem de roda nova a partir de aro, cubo e raios.", 150, none,
  [q("rodas", "single_choice", "Quais rodas?", { required: true, choices: AMBOS }),
   q("pecas", "long_text", "Aro e cubo que você quer usar", { help: "Se já tem as peças, conte quais são. Se não, ajudamos a escolher." })],
  { category: "rodas", photo: "rodas", featured: false, turnaround: "2 a 4 dias úteis",
    headline: "Montagem de roda (raiação)",
    intro: "Roda feita sob medida para o seu uso: calculamos os raios, montamos e centramos no centralizador com tensiômetro.",
    includes: ["Cálculo do tamanho dos raios", "Raiação", "Tensionamento com tensiômetro", "Centragem lateral e radial", "Fita de aro"],
    faq: [] });

// ---------------- Suspensão e componentes
add("revisao-de-suspensao", "Revisão de suspensão",
  "Troca de óleo e retentores do garfo ou do amortecedor para voltar a trabalhar macio.", 180, none,
  [q("qual", "single_choice", "O que revisar?", { required: true, choices: ["Garfo (suspensão dianteira)", "Amortecedor traseiro", "Os dois"] }),
   q("modelo", "short_text", "Marca e modelo", { help: "Ex.: RockShox Judy, Suntour XCR." }),
   q("sintoma", "multiple_choice", "O que está acontecendo?", { choices: ["Vazando óleo", "Travada ou dura", "Afundando", "Barulho", "Só manutenção"] }), fotos()],
  { category: "suspensao", photo: "suspensao", featured: true, turnaround: "3 a 5 dias úteis",
    headline: "Revisão de suspensão",
    intro: "Suspensão sem manutenção perde rendimento e pode estragar as bengalas. Desmontamos, limpamos, trocamos óleo e retentores e regulamos para o seu peso.",
    includes: ["Desmontagem e limpeza", "Troca de óleo", "Troca de retentores e anéis de vedação", "Lubrificação", "Ajuste do SAG e do retorno"],
    faq: [["De quanto em quanto tempo revisar?", "A revisão básica a cada 50 horas de uso e a completa uma vez por ano, segundo a maioria dos fabricantes."], ["Vocês revisam qualquer marca?", "As principais, sim. Para modelos mais raros, confirmamos a disponibilidade do kit de vedação no orçamento."]] });

add("manutencao-de-movimento-central", "Manutenção de movimento central",
  "Limpeza ou troca do rolamento do pedivela para acabar com estalos e folgas.", 60, none,
  [q("sintoma", "multiple_choice", "O que está acontecendo?", { required: true, choices: ["Estalo ao pedalar", "Folga no pedivela", "Pedal pesado", "Não sei"] }), obs("Conte mais, se quiser")],
  { category: "suspensao", photo: "transmissao", featured: false, turnaround: "1 dia útil",
    headline: "Manutenção de movimento central",
    intro: "Aquele estalo a cada pedalada costuma vir do movimento central. Desmontamos, limpamos ou trocamos o rolamento e montamos com o torque certo.",
    includes: ["Desmontagem do pedivela", "Limpeza e lubrificação", "Troca do rolamento, se necessário", "Montagem com torquímetro"],
    faq: [] });

add("manutencao-de-cubos-e-direcao", "Manutenção de cubos e caixa de direção",
  "Limpeza, lubrificação e ajuste de folga dos rolamentos das rodas e do guidão.", 60, none,
  [q("onde", "multiple_choice", "Onde está o problema?", { required: true, choices: ["Cubo dianteiro", "Cubo traseiro", "Caixa de direção (guidão)", "Não sei"] }),
   q("sintoma", "multiple_choice", "O que você sente?", { choices: ["Folga", "Barulho", "Roda girando pesado", "Guidão travando"] })],
  { category: "suspensao", photo: "oficina", featured: false, turnaround: "1 dia útil",
    headline: "Manutenção de cubos e caixa de direção",
    intro: "Rolamento sujo ou com folga deixa a bike pesada e insegura. Limpamos, engraxamos e ajustamos, ou trocamos o que estiver gasto.",
    includes: ["Desmontagem e limpeza", "Graxa nova", "Ajuste de folga", "Troca de rolamentos ou esferas, se necessário"],
    faq: [] });

add("manutencao-de-canote-retratil", "Manutenção de canote retrátil",
  "Revisão do canote dropper: sangria, troca de cabo e limpeza.", 120, none,
  [q("modelo", "short_text", "Marca e modelo do canote"),
   q("sintoma", "multiple_choice", "O que está acontecendo?", { required: true, choices: ["Não sobe", "Não desce", "Afunda sozinho", "Folga", "Só manutenção"] })],
  { category: "suspensao", photo: "oficina", featured: false, turnaround: "2 a 4 dias úteis",
    headline: "Manutenção de canote retrátil",
    intro: "Canote que afunda sozinho ou não volta tem conserto. Fazemos a revisão, a sangria (nos hidráulicos) e a troca do cabo.",
    includes: ["Limpeza e lubrificação", "Sangria (modelos hidráulicos)", "Troca de cabo e conduíte", "Ajuste do acionador"],
    faq: [] });

// ---------------- Montagem e upgrades
add("montagem-de-bike-nova", "Montagem de bike nova (na caixa)",
  "Comprou pela internet? A gente monta, regula e deixa pronta para pedalar.", 150, none,
  [q("tipo", "single_choice", "Tipo de bike", { required: true, choices: ["Speed", "MTB", "Gravel", "Urbana", "Elétrica", "Infantil"] }),
   q("coleta", "single_choice", "Quer que a gente busque a caixa?", { help: "Se sim, peça também o serviço de coleta.", choices: ["Sim, vou pedir a coleta", "Não, eu levo na oficina"] }),
   q("loja", "short_text", "Onde você comprou?", { help: "Opcional. Ajuda a saber o que vem montado." })],
  { category: "montagem", photo: "montagem", featured: true, turnaround: "1 a 2 dias úteis",
    headline: "Comprou a bike na internet? A gente monta para você",
    intro: "A bike chega na caixa com metade das peças soltas e nada regulado. Buscamos a caixa, montamos, lubrificamos e regulamos tudo com cuidado.\n\nVocê compra, a gente cuida de todo o resto.",
    includes: ["Montagem completa (guidão, rodas, pedais, selim)", "Regulagem de freios e câmbio", "Aperto com torque correto", "Lubrificação", "Calibragem", "Ajuste de altura do selim para você", "Teste de rodagem"],
    faq: [["Posso pedir a coleta da caixa?", "Pode. Peça a Coleta de bike junto e informe que é uma caixa."], ["Montagem de loja online garante a bike?", "A montagem por oficina costuma ser exigida pela garantia de muitas marcas. Guarde a nota do serviço."]] });

add("montagem-de-componentes", "Instalação de peças e upgrades",
  "Troca de guidão, mesa, selim, pedivela, pedais e outras peças que você escolher.", null, none,
  [q("pecas", "long_text", "Quais peças você quer instalar?", { required: true }),
   q("tem", "single_choice", "As peças", { choices: ["Já tenho", "Quero orçamento com peças"] }), fotos("Foto da bike e das peças, se tiver.")],
  { category: "montagem", photo: "oficina", featured: false, turnaround: "1 a 2 dias úteis",
    headline: "Instalação de peças e upgrades",
    intro: "Guidão mais largo, selim mais confortável, pedal clip: instalamos as peças que você escolher e checamos a compatibilidade antes.",
    includes: ["Checagem de compatibilidade", "Instalação das peças", "Regulagens necessárias", "Teste"],
    faq: [] });

add("instalacao-de-acessorios", "Instalação de acessórios",
  "Bagageiro, para-lama, farol, suporte de celular, ciclocomputador, campainha e afins.", 20, none,
  [q("itens", "multiple_choice", "O que instalar?", { required: true, choices: ["Bagageiro", "Para-lama", "Farol ou lanterna", "Suporte de celular", "Ciclocomputador", "Caramanhola", "Campainha", "Descanso", "Outro"] }),
   obs("Detalhes dos acessórios")],
  { category: "montagem", photo: "montagem", featured: false, turnaround: "Na hora",
    headline: "Instalação de acessórios",
    intro: "Deixe a bike do seu jeito. Instalamos firme e no lugar certo, sem atrapalhar freios, cabos e rodas.",
    includes: ["Instalação firme e alinhada", "Organização de cabos", "Teste de funcionamento"],
    faq: [] });

add("manutencao-de-bike-eletrica", "Manutenção de bike elétrica",
  "Revisão, diagnóstico elétrico, freios e transmissão de bikes e patinetes de pedal assistido.", 150, none,
  [q("marca", "short_text", "Marca e modelo da bike", { required: true }),
   q("motor", "single_choice", "Onde fica o motor?", { choices: ["Na roda traseira", "Na roda dianteira", "No pedivela (central)", "Não sei"] }),
   q("sintoma", "multiple_choice", "O que está acontecendo?", { choices: ["Bateria durando pouco", "Motor não liga", "Erro no display", "Barulho", "Só revisão"] }), fotos()],
  { category: "montagem", photo: "eletrica", featured: true, turnaround: "2 a 5 dias úteis",
    headline: "Manutenção de bike elétrica",
    intro: "Bike elétrica pesa mais e anda mais rápido, então freios, pneus e transmissão gastam mais. Revisamos a parte mecânica e fazemos o diagnóstico elétrico.",
    includes: ["Revisão mecânica completa", "Checagem de conectores e chicote", "Teste de bateria e carregador", "Leitura de erros do display", "Regulagem de freios para o peso extra"],
    faq: [["Vocês consertam motor e bateria?", "Avaliamos caso a caso. Alguns reparos dependem de peça do fabricante."]] });

// ---------------- Lavagem e bike fit
add("lavagem-detalhada", "Lavagem detalhada",
  "Lavagem completa com desengraxante na transmissão, secagem e lubrificação.", 60, none,
  [q("sujeira", "single_choice", "Quão suja está a bike?", { choices: ["Só poeira", "Suja de rua", "Muita lama ou areia"] }),
   q("tipo", "single_choice", "Tipo de bike", { choices: ["Speed", "MTB", "Urbana", "Elétrica"] })],
  { category: "cuidados", photo: "lavagem", featured: false, turnaround: "Pronta no mesmo dia",
    headline: "Lavagem detalhada",
    intro: "Areia de praia e maresia de Salvador acabam com a transmissão. Lavamos a bike inteira com produtos próprios, sem jato forte nos rolamentos.",
    includes: ["Lavagem do quadro e das rodas", "Desengraxante na corrente, cassete e coroas", "Secagem", "Lubrificação da transmissão", "Polimento leve"],
    faq: [["Pode lavar bike elétrica?", "Pode, com cuidado nas partes elétricas. Não usamos jato de alta pressão."]] });

add("bike-fit", "Bike fit",
  "Ajuste da bike ao seu corpo para pedalar com conforto, sem dor e com mais rendimento.", 250,
  { mode: "slot", calendar: "cal-oficina", duration: 120, step: 60, buffer: 0, notice: 24, ahead: 30, kind: "service" },
  [q("tipo", "single_choice", "Tipo de bike", { required: true, choices: ["Speed", "Triathlon", "MTB", "Gravel", "Urbana"] }),
   q("dor", "multiple_choice", "Sente alguma dor ao pedalar?", { choices: ["Joelho", "Lombar", "Pescoço ou ombros", "Mãos dormentes", "Selim", "Não sinto dor"] }),
   q("volume", "dropdown", "Quanto você pedala por semana?", { choices: ["Até 50 km", "50 a 150 km", "150 a 300 km", "Mais de 300 km"] }),
   q("sapatilha", "single_choice", "Usa sapatilha com taquinho?", { choices: ["Sim", "Não"] })],
  { category: "cuidados", photo: "bikefit", featured: false, turnaround: "Sessão de cerca de 2h",
    headline: "Bike fit: a bike do tamanho do seu corpo",
    intro: "Dor no joelho, na lombar ou mão dormente quase sempre vêm de ajuste errado. No bike fit medimos você na bike e ajustamos selim, guidão e taquinhos.\n\nVenha com a roupa e a sapatilha que você usa para pedalar.",
    includes: ["Entrevista sobre seu uso e dores", "Medidas corporais", "Ajuste de altura e recuo do selim", "Ajuste de guidão e mesa", "Ajuste de taquinhos", "Relatório com as medidas finais"],
    faq: [["Preciso levar minha bike?", "Sim, o ajuste é feito na sua bike, presa no rolo."], ["Quanto tempo leva?", "Cerca de 2 horas. Escolha o horário no pedido."]] });

// ---------------- Coleta, entrega e viagem
add("coleta-de-bike", "Coleta de bike", null, null, null, null,
  { category: "logistica", photo: "coleta", featured: true, turnaround: "Você escolhe o horário",
    headline: "A gente busca a sua bike",
    intro: "Escolha o dia e o horário, informe o endereço e pronto: um coletor busca a bike, leva para a oficina e devolve quando o serviço terminar.\n\nDá para pedir a coleta junto com qualquer serviço.",
    includes: ["Busca no endereço e no horário marcado", "Transporte seguro até a oficina", "Devolução no mesmo endereço ou em outro", "Aviso pelo WhatsApp quando estiver a caminho"],
    faq: [["Quais bairros vocês atendem?", "Atendemos Salvador. Se tiver dúvida sobre o seu bairro, chame no WhatsApp."], ["Preciso estar em casa?", "Alguém precisa entregar a bike ao coletor. Deixe o recado no campo de observações (portaria, quem vai receber)."]] });

add("embalagem-para-viagem", "Embalagem para viagem",
  "Desmontamos e embalamos a bike em caixa ou mala para avião e ônibus; na volta, remontamos.", 120, none,
  [q("tipo", "single_choice", "Embalar ou remontar?", { required: true, choices: ["Desmontar e embalar", "Remontar depois da viagem", "Os dois"] }),
   q("mala", "single_choice", "Você tem mala ou caixa de bike?", { choices: ["Tenho mala de bike", "Tenho caixa", "Preciso de caixa"] }),
   q("data", "date", "Data da viagem", { help: "Para a gente se programar." })],
  { category: "logistica", photo: "viagem", featured: false, turnaround: "Combine a data no pedido",
    headline: "Embalagem de bike para viagem",
    intro: "Prova fora, viagem de férias ou mudança: desmontamos, protegemos cada parte e embalamos para a bike chegar inteira.",
    includes: ["Desmontagem de rodas, pedais e guidão", "Proteção do quadro e do câmbio", "Embalagem na mala ou caixa", "Remontagem e regulagem na volta (opcional)"],
    faq: [["Vocês fornecem a caixa?", "Conseguimos caixa de papelão de bike, conforme disponibilidade. Informe no pedido."]] });

add("diagnostico-e-orcamento", "Diagnóstico e orçamento",
  "Não sabe o que a bike tem? Avaliamos e mandamos o orçamento sem compromisso.", null, none,
  [q("problema", "long_text", "O que está acontecendo com a bike?", { required: true, help: "Conte do seu jeito: barulhos, quando acontece, o que mudou." }), fotos()],
  { category: "revisao", photo: "atendimento", featured: false, turnaround: "Orçamento em até 1 dia útil",
    headline: "Diagnóstico e orçamento",
    intro: "Às vezes a gente só sabe que tem algo errado. Avaliamos a bike inteira e mandamos o orçamento item por item, para você decidir o que fazer.",
    includes: ["Avaliação completa da bike", "Teste de rodagem", "Orçamento detalhado pelo WhatsApp", "Fotos do que precisa de atenção"],
    faq: [["O diagnóstico é cobrado?", "O valor é combinado com a oficina e costuma ser abatido se você aprovar o serviço."]] });

// ---------------- SQL
const sq = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const pageJson = (p) => JSON.stringify({ ...p, faq: p.faq.map(([q, a]) => ({ q, a })) });
const EXISTING = { "coleta-de-bike": "svv-coleta-1", "revisao-completa": "svv-revisao-1", "troca-de-pneu": "svv-pneu-1" };

let out = `-- Catálogo inicial de serviços da oficina + conteúdo da página de cada serviço no site.
-- Gerado por gen/catalogo.mjs (não editar à mão). Depois disto, tudo se edita no painel (Serviços).
-- Preços "a partir de" são sugestões: revisar no painel antes de divulgar.

-- Página do serviço no site (/servicos/:slug): JSON {category, photo, headline, intro, includes[], turnaround, featured, faq[{q,a}]}.
-- Vive na versão do serviço (é publicada junto com nome, preço e perguntas).
ALTER TABLE service_versions ADD COLUMN page TEXT NOT NULL DEFAULT '{}';

`;
// Os três serviços que já existiam ganham o conteúdo da página (a coluna é nova; versões antigas tinham '{}')
const revisaoCompletaPage = { category: "revisao", photo: "oficina", featured: true, turnaround: "1 dia útil",
  headline: "Revisão completa com horário marcado",
  intro: "Limpeza, regulagem de freios e câmbio, lubrificação e checagem geral, com hora marcada para você deixar a bike e já saber quando buscar.",
  includes: ["Limpeza da bike e da transmissão", "Regulagem de freios e câmbio", "Lubrificação", "Centragem leve das rodas", "Checagem de folgas e desgaste", "Relatório do que precisa de atenção"],
  faq: [["Preciso marcar horário?", "Sim. Escolha o dia e o horário no pedido e traga a bike nesse horário."]] };
const pneuQ = null;
for (const s of S) if (EXISTING[s.slug]) out += `UPDATE service_versions SET page = ${sq(pageJson(s.page))} WHERE id = '${EXISTING[s.slug]}';\n`;
out += `UPDATE service_versions SET page = ${sq(pageJson(revisaoCompletaPage))} WHERE id = 'svv-revisao-1';\n\n`;

let pos = 0;
const order = ["coleta-de-bike", "revisao-basica", "revisao-completa", "revisao-geral", "diagnostico-and-orcamento"];
for (const s of S) {
  if (EXISTING[s.slug]) continue;
  const id = `svc-${s.slug}`, vid = `svv-${s.slug}-1`;
  const sc = s.sched;
  const slot = sc.mode === "slot";
  out += `INSERT INTO services (id, slug, position, current_version_id, created_at, updated_at) VALUES (${sq(id)}, ${sq(s.slug)}, 0, ${sq(vid)}, ${PUBLISHED}, ${PUBLISHED});\n`;
  out += `INSERT INTO service_versions (id, service_id, version, name, description, price_from_cents, scheduling_mode, appointment_kind, calendar_id, duration_min, slot_step_min, buffer_min, min_notice_hours, max_days_ahead, questions, page, published_at, created_at) VALUES\n  (${sq(vid)}, ${sq(id)}, 1, ${sq(s.name)}, ${sq(s.description)}, ${s.price == null ? "NULL" : s.price * 100}, ${sq(sc.mode)}, ${sq(slot ? sc.kind : "service")}, ${slot ? sq(sc.calendar) : "NULL"}, ${slot ? sc.duration : "NULL"}, ${slot ? sc.step : 30}, ${slot ? sc.buffer : 0}, ${slot ? sc.notice : 0}, ${slot ? sc.ahead : 30},\n   ${sq(JSON.stringify(s.questions))},\n   ${sq(pageJson(s.page))}, ${PUBLISHED}, ${PUBLISHED});\n\n`;
}
// Ordem no site e no formulário: coleta primeiro, depois por categoria
const catOrder = ["logistica", "revisao", "freios", "transmissao", "rodas", "suspensao", "montagem", "cuidados"];
const all = [...S.map((s) => ({ slug: s.slug, cat: s.page.category })), { slug: "revisao-completa", cat: "revisao" }];
all.sort((a, b) => (a.slug === "coleta-de-bike" ? -1 : b.slug === "coleta-de-bike" ? 1 : catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat)));
out += "-- Ordem: coleta primeiro, depois por categoria\n";
all.forEach((s, i) => { out += `UPDATE services SET position = ${i} WHERE slug = '${s.slug}';\n`; });
process.stdout.write(out);
